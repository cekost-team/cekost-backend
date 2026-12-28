const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Room = require('../models/Room');
const Tenant = require('../models/Tenant');
const { batalkanTagihanPenghuniPindah } = require('../services/aktivasiPenghuni');

const statusFrontend = (status) => status === 'belum bayar' ? 'belum_bayar' : status === 'VERIFYING' ? 'belum_bayar' : status;

const toFrontendInvoice = async (invoice) => {
  await invoice.populate('tenantId');
  await invoice.populate('roomId');
  const payments = await Payment.find({
    invoiceId: invoice._id,
    status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] }
  }).sort({ tanggalBayar: 1 });
  const terbayar = invoice.jumlahTerbayar || 0;
  const jumlah = invoice.nominal || 0;
  let status = statusFrontend(invoice.status);
  if (invoice.status === 'dibatalkan') status = 'dibatalkan';
  else if (terbayar >= jumlah) status = 'lunas';
  else if (new Date(invoice.jatuhTempo) < new Date()) status = 'telat';
  else if (terbayar > 0) status = 'sebagian';

  return {
    id: invoice._id,
    tenantId: invoice.tenantId?._id,
    tenantNama: invoice.tenantId?.namaLengkap,
    noHp: invoice.tenantId?.telepon || '',
    kamarNomor: invoice.roomId?.nomorKamar,
    lantai: invoice.roomId?.lantai || 1,
    kamarTipe: invoice.roomId?.tipe,
    periode: invoice.periode,
    tanggalTerbit: invoice.createdAt?.toISOString().slice(0, 10),
    jumlah,
    jatuhTempo: invoice.jatuhTempo?.toISOString().slice(0, 10),
    terbayar,
    sisa: invoice.status === 'dibatalkan' ? 0 : Math.max(0, jumlah - terbayar),
    status,
    jenis: 'otomatis',
    keterangan: '',
    pembayaran: payments.map((payment) => ({
      id: payment._id,
      tanggal: payment.tanggalBayar,
      jumlah: payment.nominal,
      metode: payment.metode
    }))
  };
};

exports.getInvoices = async (req, res) => {
  try {
    const filter = {};
    if (req.query.period) filter.periode = req.query.period;
    const roomIds = await require('../models/Room').find({ ownerId: req.user._id }).distinct('_id');
    filter.roomId = { $in: roomIds };
    // Tagihan belum bayar milik penghuni yang sudah pindah dibatalkan,
    // termasuk data lama sebelum aturan check-out ini ada.
    await batalkanTagihanPenghuniPindah(roomIds);
    const invoices = await Invoice.find(filter).sort({ periode: -1, createdAt: -1 });
    res.json({ success: true, message: 'Daftar tagihan berhasil dimuat', data: await Promise.all(invoices.map(toFrontendInvoice)) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) return res.status(404).json({ success: false, message: 'Tagihan tidak ditemukan' });
    // Hanya pemilik kamar atau penghuni pemilik tagihan yang boleh melihatnya.
    const Room = require('../models/Room');
    const Tenant = require('../models/Tenant');
    const [ownedRoom, ownTenant] = await Promise.all([
      Room.findOne({ _id: invoice.roomId, ownerId: req.user._id }).select('_id'),
      Tenant.findOne({ _id: invoice.tenantId, userId: req.user._id }).select('_id'),
    ]);
    if (!ownedRoom && !ownTenant) {
      return res.status(404).json({ success: false, message: 'Tagihan tidak ditemukan' });
    }
    res.json({ success: true, message: 'Detail tagihan berhasil dimuat', data: await toFrontendInvoice(invoice) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getMyInvoices = async (req, res) => {
  try {
    const Tenant = require('../models/Tenant');
    const tenant = await Tenant.findOne({ userId: req.user._id, status: { $in: ['aktif', 'menunggu'] } });
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    const invoices = await Invoice.find({ tenantId: tenant._id }).sort({ periode: -1 });
    res.json({ success: true, message: 'Daftar tagihan penghuni berhasil dimuat', data: await Promise.all(invoices.map(toFrontendInvoice)) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.generateInvoices = async (req, res) => {
  try {
    const now = new Date();
    const periode = req.body?.periode || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const rooms = await Room.find({ ownerId: req.user._id });
    const tenants = await Tenant.find({ roomId: { $in: rooms.map((r) => r._id) }, status: 'aktif' }).populate('roomId');
    let created = 0;
    for (const tenant of tenants) {
      const exists = await Invoice.findOne({ tenantId: tenant._id, periode });
      if (exists) continue;
      const [year, month] = periode.split('-').map(Number);
      const jatuhTempo = new Date(Date.UTC(year, month - 1, Math.min(28, tenant.tanggalJatuhTempo || 5), 12));
      await Invoice.create({
        tenantId: tenant._id,
        roomId: tenant.roomId._id,
        periode,
        nominal: tenant.hargaSewa || tenant.roomId.harga,
        jatuhTempo,
        jumlahTerbayar: 0,
        status: jatuhTempo < now ? 'telat' : 'belum bayar'
      });
      created += 1;
    }
    res.json({ success: true, message: created ? `${created} tagihan periode ${periode} berhasil dibuat` : `Tagihan periode ${periode} sudah lengkap`, data: { created, periode } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
