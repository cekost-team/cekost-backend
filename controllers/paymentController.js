const mongoose = require('mongoose');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const Payment = require('../models/Payment');
const Invoice = require('../models/Invoice');
const Tenant = require('../models/Tenant');
const Room = require('../models/Room');
const { uploadDirectory } = require('../middlewares/paymentProofUpload');
const { inspectReceipt } = require('../services/paymentOcr');
const { sendToOwner } = require('../services/paymentEvents');
const { aktifkanPenghuniBilaLunas } = require('../services/aktivasiPenghuni');
const PROOF_SIGNATURES = {
  'image/jpeg': (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  'image/png': (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  'image/webp': (buffer) =>
    buffer.subarray(0, 4).toString() === 'RIFF' &&
    buffer.subarray(8, 12).toString() === 'WEBP',
};

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

const PENDING_STATUSES = ['PENDING_OWNER', 'menunggu_verifikasi'];
const REJECTED_STATUSES = ['REJECTED', 'ditolak'];
const EXCLUDED_PAYMENT_STATUSES = [...PENDING_STATUSES, ...REJECTED_STATUSES];

async function removeUploadedFile(filePath) {
  if (!filePath) return;
  await fs.unlink(filePath).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

const calculateInvoiceStatus = (invoice) => {
  if (invoice.status === 'dibatalkan') return 'dibatalkan';
  if (invoice.jumlahTerbayar >= invoice.nominal) return 'lunas';
  if (invoice.jumlahTerbayar > 0) {
    return new Date() > invoice.jatuhTempo ? 'telat' : 'sebagian';
  }
  return new Date() > invoice.jatuhTempo ? 'telat' : 'belum bayar';
};

// Fungsi mencatat pembayaran
const createPayment = async (req, res) => {
  try {
    const nominal = Number(req.body.nominal ?? req.body.jumlah);
    const tanggalBayar = req.body.tanggalBayar || req.body.tanggal;
    const metode = req.body.metode;
    const urlBukti = req.body.urlBukti || req.body.buktiNama || null;
    const invoiceId = req.params.id;

    // 1. Cari tagihan berdasarkan ID
    const invoice = await Invoice.findById(invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Tagihan tidak ditemukan' });
    }
    // Pemilik hanya boleh mencatat pembayaran untuk kamar miliknya sendiri.
    const ownedRoom = await Room.findOne({ _id: invoice.roomId, ownerId: req.user._id }).select('_id');
    if (!ownedRoom) {
      return res.status(404).json({ success: false, message: 'Tagihan tidak ditemukan' });
    }
    if (invoice.status === 'dibatalkan') {
      return res.status(400).json({ success: false, message: 'Tagihan ini sudah dibatalkan karena penghuni check-out.' });
    }
    const tanggal = new Date(tanggalBayar);
    if (!tanggalBayar || Number.isNaN(tanggal.getTime()) || tanggal > new Date()) {
      return res.status(400).json({ success: false, message: 'Tanggal pembayaran tidak valid.' });
    }
    if (!metode || !String(metode).trim()) {
      return res.status(400).json({ success: false, message: 'Metode pembayaran wajib dipilih.' });
    }

    // 2. Validasi aturan bisnis: Pembayaran tidak boleh melebihi sisa tagihan
    const sisaTagihan = invoice.nominal - invoice.jumlahTerbayar;
    if (!Number.isSafeInteger(nominal) || nominal <= 0) {
      return res.status(400).json({ success: false, message: 'Nominal pembayaran harus berupa angka positif.' });
    }
    if (nominal > sisaTagihan) {
      return res.status(400).json({ 
        success: false, 
        message: `Nominal pembayaran melebihi sisa tagihan. Sisa tagihan saat ini: Rp${sisaTagihan}` 
      });
    }

    // 3. Buat record Pembayaran baru
    const newPayment = new Payment({
      invoiceId: invoice._id,
      tenantId: invoice.tenantId,
      nominal,
      tanggalBayar: tanggal,
      metode: String(metode).trim(),
      catatan: String(req.body.catatan || '').trim().slice(0, 500),
      referensi: String(req.body.referensi || '').trim().slice(0, 100),
      buktiData: /^data:image\/(?:jpeg|png|webp);base64,/.test(String(req.body.buktiData || ''))
        && String(req.body.buktiData).length <= 2800000
        ? String(req.body.buktiData)
        : undefined,
      urlBukti: urlBukti || null,
      status: 'terverifikasi',
      diverifikasiOleh: req.user._id,
      diverifikasiPada: new Date(),
      dicatatOleh: req.user._id
    });

    // 4. Update data Tagihan (Invoice)
    invoice.jumlahTerbayar += nominal;

    // Tentukan status baru berdasarkan aturan bisnis
    if (invoice.jumlahTerbayar >= invoice.nominal) {
      invoice.status = 'lunas';
    } else {
      // Jika belum lunas, cek apakah sudah lewat jatuh tempo
      const hariIni = new Date();
      if (hariIni > invoice.jatuhTempo) {
        invoice.status = 'telat';
      } else {
        invoice.status = 'sebagian';
      }
    }

    // 5. Simpan keduanya ke Database secara bersamaan
    await Promise.all([
      newPayment.save(),
      invoice.save()
    ]);
    // Pembayaran terverifikasi yang melunasi tagihan pertama mengaktifkan
    // penghuni menunggu dan mengubah kamar dipesan menjadi terisi.
    const penghuniDiaktifkan = await aktifkanPenghuniBilaLunas(invoice);

    res.status(201).json({
      success: true,
      message: penghuniDiaktifkan
        ? 'Pembayaran berhasil dicatat. Penghuni sekarang Aktif dan kamarnya Terisi.'
        : 'Pembayaran berhasil dicatat',
      data: {
        pembayaran: newPayment,
        statusTagihanSekarang: invoice.status,
        sisaTagihan: invoice.nominal - invoice.jumlahTerbayar
      }
    });

  } catch (error) {
    res.status(500).json({ success: false, message: 'Terjadi kesalahan server', error: error.message });
  }
};

const submitPaymentProof = async (req, res) => {
  const uploadedPath = req.file?.path;
  let keepUploadedFile = false;
  let submittedImageHash = '';
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Pilih gambar bukti pembayaran terlebih dahulu.' });
    }

    const tenant = await Tenant.findOne({ userId: req.user._id, status: { $in: ['aktif', 'menunggu'] } });
    if (!tenant) {
      return res.status(404).json({ success: false, message: 'Data penghuni aktif tidak ditemukan.' });
    }

    const invoiceId = req.params.id || req.body.invoiceId;
    if (!mongoose.isValidObjectId(invoiceId)) {
      return res.status(400).json({ success: false, message: 'ID tagihan tidak valid.' });
    }

    const invoice = await Invoice.findById(invoiceId);
    if (!invoice || String(invoice.tenantId) !== String(tenant._id)) {
      return res.status(404).json({ success: false, message: 'Tagihan tidak ditemukan untuk akun ini.' });
    }

    const room = await Room.findById(invoice.roomId).select('ownerId nomorKamar');
    if (!room?.ownerId) {
      return res.status(404).json({ success: false, message: 'Pemilik kamar untuk tagihan ini tidak ditemukan.' });
    }

    const nominal = Number(req.body.nominal);
    const sisaTagihan = invoice.nominal - invoice.jumlahTerbayar;
    if (!Number.isSafeInteger(nominal) || nominal <= 0 || nominal > sisaTagihan) {
      return res.status(400).json({
        success: false,
        message: `Nominal harus lebih dari Rp0 dan tidak melebihi sisa tagihan Rp${Math.max(0, sisaTagihan)}.`
      });
    }

    const tanggalBayar = new Date(req.body.tanggalBayar);
    if (Number.isNaN(tanggalBayar.getTime()) || tanggalBayar > new Date()) {
      return res.status(400).json({ success: false, message: 'Tanggal pembayaran tidak valid.' });
    }

    const metode = String(req.body.metode || '').trim();
    if (!['QRIS', 'Transfer bank', 'Dompet digital'].includes(metode)) {
      return res.status(400).json({ success: false, message: 'Metode pembayaran tidak valid.' });
    }

    const imageBuffer = await fs.readFile(uploadedPath);
    if (!PROOF_SIGNATURES[req.file.mimetype]?.(imageBuffer)) {
      await removeUploadedFile(uploadedPath);
      return res.status(400).json({
        success: false,
        message: 'Isi file tidak sesuai dengan format gambar yang dipilih.'
      });
    }

    submittedImageHash = crypto.createHash('sha256').update(imageBuffer).digest('hex');
    if (await Payment.exists({ imageHash: submittedImageHash })) {
      await removeUploadedFile(uploadedPath);
      return res.status(409).json({
        success: false,
        message: 'Bukti transfer ini sudah pernah digunakan.'
      });
    }

    const existingSubmission = await Payment.findOne({
      invoiceId: invoice._id,
      tenantId: tenant._id,
      status: { $in: PENDING_STATUSES }
    });
    if (existingSubmission) {
      return res.status(409).json({
        success: false,
        message: 'Bukti pembayaran untuk tagihan ini masih menunggu verifikasi.'
      });
    }

    const receipt = await inspectReceipt(uploadedPath, nominal);
    const relativeProofPath = path.posix.join('uploads', 'payment-proofs', path.basename(uploadedPath));
    const originalInvoiceStatus = calculateInvoiceStatus(invoice);
    invoice.status = 'VERIFYING';
    await invoice.save();

    let payment;
    try {
      payment = await Payment.create({
        invoiceId: invoice._id,
        tenantId: tenant._id,
        kostId: room.ownerId,
        proofImageUrl: relativeProofPath,
        imageHash: submittedImageHash,
        expectedAmount: nominal,
        extractedData: {
          detectedAmount: receipt.detectedAmount,
          isStatusSuccess: receipt.isStatusSuccess,
          rawText: receipt.rawText.slice(0, 5000)
        },
        systemValidationStatus: receipt.systemValidationStatus,
        nominal,
        tanggalBayar,
        metode,
        status: 'PENDING_OWNER',
        dicatatOleh: req.user._id
      });
      keepUploadedFile = true;
    } catch (error) {
      const competingSubmission = error.code === 11000 && await Payment.exists({
        invoiceId: invoice._id,
        tenantId: tenant._id,
        status: { $in: PENDING_STATUSES }
      });
      invoice.status = competingSubmission ? 'VERIFYING' : originalInvoiceStatus;
      await invoice.save();
      throw error;
    }

    // Kirim notifikasi real-time ke pemilik kos bahwa ada pembayaran baru masuk
    sendToOwner(room.ownerId, 'payment', {
      id: payment._id,
      tenantName: tenant.namaLengkap || 'Penghuni',
      roomNumber: room.nomorKamar || '-',
      amount: payment.nominal,
      method: payment.metode,
      date: payment.tanggalBayar,
      status: payment.status,
      period: invoice.periode
    });

    res.status(201).json({
      success: true,
      message: 'Bukti pembayaran terkirim dan menunggu verifikasi pengelola.',
      data: {
        id: payment._id,
        invoiceId: payment.invoiceId,
        nominal: payment.nominal,
        tanggalBayar: payment.tanggalBayar,
        status: payment.status,
        expectedAmount: payment.expectedAmount,
        extractedData: payment.extractedData,
        systemValidationStatus: payment.systemValidationStatus,
        createdAt: payment.createdAt
      }
    });
  } catch (error) {
    if (error.code === 11000) {
      const duplicateImage = error.keyPattern?.imageHash ||
        (submittedImageHash && await Payment.exists({ imageHash: submittedImageHash }));
      return res.status(409).json({
        success: false,
        message: duplicateImage
          ? 'Bukti transfer ini sudah pernah digunakan.'
          : 'Bukti pembayaran untuk tagihan ini masih menunggu verifikasi.'
      });
    }
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  } finally {
    if (!keepUploadedFile) await removeUploadedFile(uploadedPath);
  }
};

const getPendingPaymentProofs = async (req, res) => {
  try {
    const rooms = await Room.find({ ownerId: req.user._id }).select('_id').lean();
    const invoices = await Invoice.find({ roomId: { $in: rooms.map((room) => room._id) } })
      .select('_id')
      .lean();
    const payments = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $in: PENDING_STATUSES }
    })
      .populate('tenantId', 'namaLengkap telepon')
      .populate({
        path: 'invoiceId',
        select: 'periode nominal jumlahTerbayar roomId',
        populate: { path: 'roomId', select: 'nomorKamar' }
      })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.json({
      success: true,
      data: payments.map((payment) => ({
        id: payment._id,
        invoiceId: payment.invoiceId?._id,
        period: payment.invoiceId?.periode,
        invoiceAmount: payment.invoiceId?.nominal,
        paidAmount: payment.invoiceId?.jumlahTerbayar || 0,
        tenantName: payment.tenantId?.namaLengkap || 'Penghuni',
        tenantPhone: payment.tenantId?.telepon || '',
        roomNumber: payment.invoiceId?.roomId?.nomorKamar || '-',
        amount: payment.nominal,
        method: payment.metode,
        date: payment.tanggalBayar,
        expectedAmount: payment.expectedAmount ?? payment.nominal,
        extractedData: payment.extractedData,
        systemValidationStatus: payment.systemValidationStatus || 'UNREADABLE',
        submittedAt: payment.createdAt
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getPaymentProof = async (req, res) => {
  try {
    const payment = await Payment.findOne({
      _id: req.params.id,
      status: { $in: PENDING_STATUSES }
    })
      .select('+buktiData')
      .populate('invoiceId', 'roomId');
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Bukti yang menunggu verifikasi tidak ditemukan.' });
    }

    const room = await Room.findOne({ _id: payment.invoiceId?.roomId, ownerId: req.user._id });
    if (!room) {
      return res.status(404).json({ success: false, message: 'Bukti pembayaran tidak ditemukan.' });
    }

    if (payment.proofImageUrl) {
      const fileName = path.basename(payment.proofImageUrl);
      return res.sendFile(path.join(uploadDirectory, fileName), (error) => {
        if (error && !res.headersSent) {
          res.status(error.statusCode === 404 ? 404 : 500).json({
            success: false,
            message: error.statusCode === 404 ? 'File bukti pembayaran tidak ditemukan.' : 'Bukti pembayaran gagal dibuka.'
          });
        }
      });
    }

    const legacyImage = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      payment.buktiData || ''
    );
    if (!legacyImage) {
      return res.status(404).json({ success: false, message: 'File bukti pembayaran tidak ditemukan.' });
    }
    return res.type(legacyImage[1]).send(Buffer.from(legacyImage[2], 'base64'));
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getMyPaymentSubmissions = async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ userId: req.user._id, status: { $in: ['aktif', 'menunggu'] } });
    if (!tenant) {
      return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan.' });
    }
    const submissions = await Payment.find({
      tenantId: tenant._id,
      status: { $in: [...PENDING_STATUSES, ...REJECTED_STATUSES] }
    })
      .populate('invoiceId', 'periode')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    res.json({
      success: true,
      data: submissions.map((payment) => ({
        id: payment._id,
        invoiceId: payment.invoiceId?._id,
        period: payment.invoiceId?.periode,
        amount: payment.nominal,
        status: payment.status,
        note: payment.rejectionReason || payment.catatanVerifikasi || '',
        systemValidationStatus: payment.systemValidationStatus || 'UNREADABLE',
        extractedData: payment.extractedData,
        submittedAt: payment.createdAt
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const reviewPaymentProof = async (req, res) => {
  const decision = String(req.body.decision || '');
  const rejectionNote = String(req.body.note || '').trim();
  if (!['approve', 'reject'].includes(decision)) {
    return res.status(400).json({ success: false, message: 'Keputusan verifikasi tidak valid.' });
  }
  if (decision === 'reject' && rejectionNote.length < 3) {
    return res.status(400).json({ success: false, message: 'Alasan penolakan minimal 3 karakter.' });
  }

  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const payment = await Payment.findOne({
        _id: req.params.id,
        status: { $in: PENDING_STATUSES }
      }).session(session);
      if (!payment) throw httpError(404, 'Bukti yang menunggu verifikasi tidak ditemukan.');

      const invoice = await Invoice.findById(payment.invoiceId).session(session);
      if (!invoice) throw httpError(404, 'Tagihan terkait tidak ditemukan.');
      const room = await Room.findOne({ _id: invoice.roomId, ownerId: req.user._id }).session(session);
      if (!room) throw httpError(404, 'Bukti pembayaran tidak ditemukan.');

      payment.diverifikasiOleh = req.user._id;
      payment.diverifikasiPada = new Date();
      payment.verifiedAt = payment.diverifikasiPada;

      const isLegacyPayment = payment.status === 'menunggu_verifikasi';
      if (decision === 'approve') {
        const sisaTagihan = invoice.nominal - invoice.jumlahTerbayar;
        if (payment.nominal > sisaTagihan) {
          throw httpError(409, 'Sisa tagihan berubah dan tidak cukup untuk menyetujui pembayaran ini.');
        }
        invoice.jumlahTerbayar += payment.nominal;
        payment.status = isLegacyPayment ? 'terverifikasi' : 'APPROVED';
        payment.catatanVerifikasi = '';
        payment.rejectionReason = '';
      } else {
        payment.status = isLegacyPayment ? 'ditolak' : 'REJECTED';
        payment.catatanVerifikasi = rejectionNote.slice(0, 300);
        payment.rejectionReason = rejectionNote.slice(0, 300);
      }
      invoice.status = calculateInvoiceStatus(invoice);

      await Promise.all([
        invoice.save({ session }),
        payment.save({ session })
      ]);
      result = {
        id: payment._id,
        invoiceId: invoice._id,
        paymentStatus: payment.status,
        status: invoice.status,
        remaining: Math.max(0, invoice.nominal - invoice.jumlahTerbayar)
      };
    });

    let penghuniDiaktifkan = false;
    if (decision === 'approve') {
      const invoiceLunas = await Invoice.findById(result.invoiceId);
      penghuniDiaktifkan = await aktifkanPenghuniBilaLunas(invoiceLunas);
    }
    res.json({
      success: true,
      message: decision === 'approve'
        ? penghuniDiaktifkan
          ? 'Pembayaran disetujui. Penghuni sekarang Aktif dan kamarnya Terisi.'
          : 'Pembayaran disetujui dan dicatat.'
        : 'Bukti pembayaran ditolak.',
      data: result
    });
  } catch (error) {
    if (/Transaction numbers are only allowed|replica set/i.test(error.message || '')) {
      return res.status(503).json({
        success: false,
        message: 'Verifikasi membutuhkan MongoDB yang mendukung transaksi. Gunakan MongoDB Atlas atau konfigurasi replica set.'
      });
    }
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  } finally {
    if (session) await session.endSession();
  }
};

const approvePayment = (req, res) => {
  req.body.decision = 'approve';
  return reviewPaymentProof(req, res);
};

const rejectPayment = (req, res) => {
  req.body.decision = 'reject';
  req.body.note = req.body.rejectionReason;
  return reviewPaymentProof(req, res);
};

const getPaymentsByKost = async (req, res) => {
  try {
    if (String(req.params.kostId) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Akses pembayaran kos ini ditolak.' });
    }

    const rooms = await Room.find({ ownerId: req.user._id }).select('_id').lean();
    const invoices = await Invoice.find({ roomId: { $in: rooms.map((room) => room._id) } })
      .select('_id')
      .lean();
    const payments = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) }
    })
      .populate('tenantId', 'namaLengkap telepon')
      .populate({
        path: 'invoiceId',
        select: 'periode nominal jumlahTerbayar roomId',
        populate: { path: 'roomId', select: 'nomorKamar' }
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.json({
      success: true,
      data: payments.map((payment) => ({
        id: payment._id,
        invoiceId: payment.invoiceId?._id,
        period: payment.invoiceId?.periode,
        invoiceAmount: payment.invoiceId?.nominal,
        paidAmount: payment.invoiceId?.jumlahTerbayar || 0,
        tenantName: payment.tenantId?.namaLengkap || 'Penghuni',
        tenantPhone: payment.tenantId?.telepon || '',
        roomNumber: payment.invoiceId?.roomId?.nomorKamar || '-',
        amount: payment.nominal,
        status: payment.status,
        systemValidationStatus: payment.systemValidationStatus || 'UNREADABLE',
        extractedData: payment.extractedData,
        rejectionReason: payment.rejectionReason || payment.catatanVerifikasi || '',
        submittedAt: payment.createdAt
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Fungsi mengambil seluruh riwayat pembayaran
const getAllPayments = async (req, res) => {
  try {
    // Hanya pembayaran dari kamar milik pemilik yang sedang login,
    // dan tanpa data mentah OCR/hash bukti.
    const rooms = await Room.find({ ownerId: req.user._id }).select('_id').lean();
    const invoices = await Invoice.find({ roomId: { $in: rooms.map((room) => room._id) } }).select('_id').lean();
    const payments = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $nin: EXCLUDED_PAYMENT_STATUSES }
    })
      .select('-extractedData -imageHash -proofImageUrl -buktiData')
      .populate('tenantId', 'namaLengkap')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.status(200).json({ success: true, message: 'Berhasil mengambil riwayat pembayaran', data: payments });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Terjadi kesalahan server', error: error.message });
  }
};

module.exports = {
  createPayment,
  getAllPayments,
  submitPaymentProof,
  getPendingPaymentProofs,
  getPaymentProof,
  getMyPaymentSubmissions,
  reviewPaymentProof,
  approvePayment,
  rejectPayment,
  getPaymentsByKost
};