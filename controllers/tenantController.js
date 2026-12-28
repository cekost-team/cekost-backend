const mongoose = require('mongoose');
const Tenant = require('../models/Tenant');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const User = require('../models/User');
const bcrypt = require('bcryptjs');
const { jatuhTempoPertama, periodeDari } = require('../services/jatuhTempo');
const { batalkanTagihanBelumLunas } = require('../services/aktivasiPenghuni');

const toFrontendTenant = async (tenant) => {
  await tenant.populate('roomId');
  const room = tenant.roomId;
  const latest = (await Invoice.findOne({ tenantId: tenant._id, status: { $ne: 'dibatalkan' }, $expr: { $lt: ['$jumlahTerbayar', '$nominal'] } }).sort({ periode: 1 }))
    || (await Invoice.findOne({ tenantId: tenant._id }).sort({ periode: -1 }));
  const statusMap = { 'belum bayar': 'belum_bayar', lunas: 'lunas', sebagian: 'sebagian', telat: 'telat' };
  const akun = tenant.userId ? await User.findById(tenant.userId).select('email').lean() : null;
  return {
    id: tenant._id,
    userId: tenant.userId,
    nama: tenant.namaLengkap,
    noHp: tenant.telepon,
    email: akun?.email || '',
    kamarId: room?._id,
    kamarNomor: room?.nomorKamar,
    lantai: room?.lantai || 1,
    kamarTipe: room?.tipe,
    // Portal penghuni menampilkan komponen layanan dari pengaturan kamar
    // ini (mis. Wi-Fi hanya bila fasilitasnya dicentang).
    utilitas: room?.utilitas || 'token',
    fasilitas: (Array.isArray(room?.fasilitas) ? room.fasilitas : []).map((facility) =>
      typeof facility === 'string'
        ? { name: facility, extraPrice: 0, isCustom: false }
        : {
            name: facility?.name || '',
            extraPrice: Number(facility?.extraPrice) || 0,
            isCustom: Boolean(facility?.isCustom)
          }
    ).filter((facility) => facility.name),
    tanggalMasuk: tenant.tanggalMasuk?.toISOString().slice(0, 10),
    tanggalKeluar: tenant.tanggalKeluar?.toISOString().slice(0, 10) || null,
    jatuhTempo: tenant.tanggalJatuhTempo,
    deposit: tenant.deposit,
    hargaSewa: tenant.hargaSewa || room?.harga || 0,
    catatan: tenant.catatan || '',
    status: tenant.status,
    tagihanTerbaru: latest ? {
      periode: latest.periode,
      status: statusMap[latest.status] || latest.status,
      nominal: Math.max(0, latest.nominal - latest.jumlahTerbayar),
      jatuhTempo: latest.jatuhTempo?.toISOString().slice(0, 10),
      daysLate: latest.jumlahTerbayar < latest.nominal && latest.jatuhTempo < new Date()
        ? Math.ceil((new Date() - latest.jatuhTempo) / 86400000)
        : 0,
      keterangan: latest.status
    } : null
  };
};

exports.getTenants = async (req, res) => {
  try {
    const rooms = await Room.find({ ownerId: req.user._id }).select('_id').lean();
    const owned = await Tenant.find({ roomId: { $in: rooms.map((room) => room._id) } })
      .populate('roomId')
      .sort({ namaLengkap: 1 });
    res.json({ success: true, message: 'Daftar penghuni berhasil dimuat', data: await Promise.all(owned.map(toFrontendTenant)) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id).populate('roomId');
    if (!tenant || String(tenant.roomId?.ownerId) !== String(req.user._id)) return res.status(404).json({ success: false, message: 'Penghuni tidak ditemukan' });
    res.json({ success: true, message: 'Detail penghuni berhasil dimuat', data: await toFrontendTenant(tenant) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createTenant = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let tenant;
    await session.withTransaction(async () => {
      const room = await Room.findOne({
        _id: req.body.kamarId || req.body.roomId,
        ownerId: req.user._id
      }).session(session);
      if (!room) {
        const error = new Error('Kamar tidak ditemukan');
        error.statusCode = 404;
        throw error;
      }
      if (room.status === 'terisi') {
        const error = new Error('Kamar sudah terisi');
        error.statusCode = 400;
        throw error;
      }
      if (room.status === 'dipesan') {
        const error = new Error('Kamar sedang dipesan penghuni yang menunggu pembayaran pertama');
        error.statusCode = 400;
        throw error;
      }
      const penghuniBerjalan = await Tenant.exists({
        roomId: room._id,
        status: { $in: ['aktif', 'menunggu'] },
      }).session(session);
      if (penghuniBerjalan) {
        const error = new Error('Kamar sudah ditempati atau dipesan penghuni lain');
        error.statusCode = 409;
        throw error;
      }
      if (room.status === 'perbaikan') {
        const error = new Error('Kamar sedang dalam perbaikan dan belum bisa dihuni');
        error.statusCode = 400;
        throw error;
      }
      if (!String(req.body.nama || '').trim() || !String(req.body.noHp || '').trim()) {
        const error = new Error('Nama dan nomor WhatsApp penghuni wajib diisi');
        error.statusCode = 400;
        throw error;
      }
      const tanggalMasuk = req.body.tanggalMasuk ? new Date(req.body.tanggalMasuk) : new Date();
      if (Number.isNaN(tanggalMasuk.getTime())) {
        const error = new Error('Tanggal masuk tidak valid');
        error.statusCode = 400;
        throw error;
      }
      if (tanggalMasuk.getTime() > Date.now() + 86400000) {
        const error = new Error('Tanggal masuk tidak boleh di masa depan');
        error.statusCode = 400;
        throw error;
      }

      let userId;
      if (req.body.buatAkun) {
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          const error = new Error('Email valid wajib diisi untuk membuat akun');
          error.statusCode = 400;
          throw error;
        }
        if (password.length < 8) {
          const error = new Error('Password awal minimal 8 karakter');
          error.statusCode = 400;
          throw error;
        }
        if (await User.findOne({ email }).session(session)) {
          const error = new Error('Email sudah terdaftar');
          error.statusCode = 409;
          throw error;
        }

        const [user] = await User.create([{
          nama: req.body.nama,
          email,
          password: await bcrypt.hash(password, 10),
          telepon: req.body.noHp,
          role: 'penghuni'
        }], { session });
        userId = user._id;
      }

      // Aturan wajib bayar dulu adalah penghalang, bukan peringatan:
      // tanpa pembayaran pertama yang diterima, penghuni berstatus
      // 'menunggu' dan kamar 'dipesan' (belum Aktif, belum Terisi)
      // sampai pembayaran terverifikasi melunasi tagihan pertama.
      const pembayaranPertamaDiterima = req.body.pembayaranPertamaSudahDiterima === true;
      const hargaSewa = Number(req.body.hargaSewa);
      [tenant] = await Tenant.create([{
        userId,
        roomId: room._id,
        namaLengkap: String(req.body.nama).trim(),
        telepon: String(req.body.noHp).trim(),
        tanggalMasuk,
        tanggalJatuhTempo: Math.min(28, Math.max(1, Number(req.body.jatuhTempo || req.body.tanggalJatuhTempo) || 5)),
        deposit: Math.max(0, Number(req.body.deposit) || 0),
        hargaSewa: Number.isFinite(hargaSewa) && hargaSewa > 0 ? hargaSewa : undefined,
        catatan: String(req.body.catatan || '').trim().slice(0, 500),
        status: pembayaranPertamaDiterima ? 'aktif' : 'menunggu'
      }], { session });

      room.status = pembayaranPertamaDiterima ? 'terisi' : 'dipesan';
      await room.save({ session });

      // Tagihan pertama langsung terbit untuk periode tanggal masuk,
      // jadi penghuni baru tidak menunggu job bulanan berikutnya.
      const jatuhTempo = jatuhTempoPertama(tanggalMasuk, tenant.tanggalJatuhTempo);
      const periode = periodeDari(tanggalMasuk);
      const nominalPertama = tenant.hargaSewa || room.harga;
      // Pembayaran pertama TIDAK dianggap sudah diterima secara otomatis.
      // Tagihan hanya lunas (dan pemasukan hanya tercatat) bila pemilik
      // secara eksplisit menandai pembayaran pertama sudah diterima;
      // tanpa itu tagihan terbit belum bayar, bukan pembayaran hantu.
      const metodePembayaranPertama = ['Tunai', 'Transfer bank', 'QRIS', 'Dompet digital']
        .includes(req.body.metodePembayaranPertama)
        ? req.body.metodePembayaranPertama
        : 'Tunai';
      const [invoicePertama] = await Invoice.create([{
        tenantId: tenant._id,
        roomId: room._id,
        periode,
        nominal: nominalPertama,
        jatuhTempo,
        jumlahTerbayar: pembayaranPertamaDiterima ? nominalPertama : 0,
        status: pembayaranPertamaDiterima
          ? 'lunas'
          : jatuhTempo < new Date() ? 'telat' : 'belum bayar'
      }], { session });
      if (pembayaranPertamaDiterima) {
        await Payment.create([{
          invoiceId: invoicePertama._id,
          tenantId: tenant._id,
          dicatatOleh: req.user._id,
          nominal: nominalPertama,
          metode: metodePembayaranPertama,
          tanggalBayar: tanggalMasuk,
          status: 'terverifikasi',
          catatan: 'Pembayaran pertama saat penghuni masuk'
        }], { session });
      }
    });
    res.status(201).json({
      success: true,
      message: tenant.status === 'menunggu'
        ? 'Penghuni tercatat menunggu pembayaran pertama. Status menjadi Aktif dan kamar Terisi setelah pembayaran terverifikasi.'
        : 'Penghuni baru berhasil ditambahkan',
      data: await toFrontendTenant(tenant),
    });
  } catch (error) {
    const statusCode = error.statusCode || (error.code === 11000 ? 409 : 400);
    res.status(statusCode).json({ success: false, message: error.message });
  } finally {
    await session.endSession();
  }
};

exports.updateTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id).populate('roomId');
    if (!tenant || String(tenant.roomId?.ownerId) !== String(req.user._id)) return res.status(404).json({ success: false, message: 'Penghuni tidak ditemukan' });

    if (req.body.nama !== undefined) tenant.namaLengkap = String(req.body.nama).trim();
    if (req.body.noHp !== undefined) tenant.telepon = String(req.body.noHp).trim();
    if (req.body.tanggalMasuk !== undefined) tenant.tanggalMasuk = req.body.tanggalMasuk;
    if (req.body.jatuhTempo !== undefined || req.body.tanggalJatuhTempo !== undefined) {
      tenant.tanggalJatuhTempo = Math.min(28, Math.max(1, Number(req.body.jatuhTempo || req.body.tanggalJatuhTempo) || tenant.tanggalJatuhTempo));
    }
    if (req.body.deposit !== undefined) tenant.deposit = Math.max(0, Number(req.body.deposit) || 0);
    if (req.body.hargaSewa !== undefined) {
      const hargaSewa = Number(req.body.hargaSewa);
      tenant.hargaSewa = Number.isFinite(hargaSewa) && hargaSewa > 0 ? hargaSewa : undefined;
    }
    if (req.body.catatan !== undefined) tenant.catatan = String(req.body.catatan || '').trim().slice(0, 500);

    // Pindah kamar: kamar tujuan harus milik pemilik ini dan kosong.
    const targetRoomId = req.body.kamarId || req.body.roomId;
    if (targetRoomId && String(targetRoomId) !== String(tenant.roomId?._id)) {
      const targetRoom = await Room.findOne({ _id: targetRoomId, ownerId: req.user._id });
      if (!targetRoom) return res.status(404).json({ success: false, message: 'Kamar tujuan tidak ditemukan' });
      if (targetRoom.status === 'terisi') return res.status(400).json({ success: false, message: 'Kamar tujuan sudah terisi' });
      if (targetRoom.status === 'dipesan') return res.status(400).json({ success: false, message: 'Kamar tujuan sedang dipesan penghuni yang menunggu pembayaran' });
      if (targetRoom.status === 'perbaikan') return res.status(400).json({ success: false, message: 'Kamar tujuan sedang dalam perbaikan' });
      const oldRoom = tenant.roomId;
      tenant.roomId = targetRoom._id;
      // Tagihan belum lunas ikut pindah ke kamar baru, tidak tertinggal di kamar lama.
      await Invoice.updateMany(
        { tenantId: tenant._id, status: { $nin: ['lunas', 'dibatalkan'] } },
        { $set: { roomId: targetRoom._id } }
      );
      if (tenant.status === 'aktif' || tenant.status === 'menunggu') {
        targetRoom.status = tenant.status === 'aktif' ? 'terisi' : 'dipesan';
        await targetRoom.save();
        if (oldRoom) {
          const stillOccupied = await Tenant.exists({ roomId: oldRoom._id, status: { $in: ['aktif', 'menunggu'] }, _id: { $ne: tenant._id } });
          if (!stillOccupied) {
            oldRoom.status = 'tersedia';
            await oldRoom.save();
          }
        }
      }
    }

    // Buat akun penghuni saat edit (kalau belum punya akun).
    if (req.body.buatAkun && !tenant.userId) {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, message: 'Email valid wajib diisi untuk membuat akun' });
      }
      if (password.length < 8) {
        return res.status(400).json({ success: false, message: 'Password awal minimal 8 karakter' });
      }
      if (await User.findOne({ email })) {
        return res.status(409).json({ success: false, message: 'Email sudah terdaftar' });
      }
      const user = await User.create({
        nama: tenant.namaLengkap,
        email,
        password: await bcrypt.hash(password, 10),
        telepon: tenant.telepon,
        role: 'penghuni'
      });
      tenant.userId = user._id;
    }

    // Pemilik mengganti kata sandi penghuni yang lupa.
    if (req.body.passwordBaru !== undefined) {
      const passwordBaru = String(req.body.passwordBaru || '');
      if (!tenant.userId) return res.status(400).json({ success: false, message: 'Penghuni ini belum punya akun' });
      if (passwordBaru.length < 8) return res.status(400).json({ success: false, message: 'Kata sandi baru minimal 8 karakter' });
      const akun = await User.findById(tenant.userId);
      if (!akun) return res.status(404).json({ success: false, message: 'Akun penghuni tidak ditemukan' });
      akun.password = passwordBaru;
      await akun.save();
    }

    // Perubahan status ikut mengatur status kamar. Form lama mengirim
    // 'keluar' untuk check-out; nilai itu harus berarti 'pindah', bukan
    // diam-diam diabaikan sampai status balik lagi ke 'aktif'.
    if (req.body.status !== undefined) {
      const statusBaru = req.body.status === 'keluar' ? 'pindah' : req.body.status;
      if (!['aktif', 'menunggu', 'pindah'].includes(statusBaru)) {
        return res.status(400).json({ success: false, message: 'Status penghuni tidak valid' });
      }
      // Penghalang bayar dulu: penghuni menunggu tidak bisa dijadikan
      // Aktif manual sebelum tagihan pertamanya lunas terverifikasi.
      if (tenant.status === 'menunggu' && statusBaru === 'aktif') {
        const tagihanPertama = await Invoice.findOne({ tenantId: tenant._id }).sort({ periode: 1, createdAt: 1 });
        if (!tagihanPertama || tagihanPertama.jumlahTerbayar < tagihanPertama.nominal) {
          return res.status(400).json({
            success: false,
            message: 'Penghuni belum bisa Aktif: pembayaran pertama belum lunas terverifikasi. Catat atau verifikasi pembayarannya dulu.',
          });
        }
      }
      const statusBerubah = statusBaru !== tenant.status;
      tenant.status = statusBaru;
      if (statusBaru === 'pindah' && statusBerubah) {
        await batalkanTagihanBelumLunas(tenant._id);
      }
      const room = await Room.findById(tenant.roomId);
      if (room) {
        if (tenant.status === 'pindah') {
          if (statusBerubah || !tenant.tanggalKeluar) tenant.tanggalKeluar = new Date();
          const stillOccupied = await Tenant.exists({ roomId: room._id, status: { $in: ['aktif', 'menunggu'] }, _id: { $ne: tenant._id } });
          if (!stillOccupied && ['terisi', 'dipesan'].includes(room.status)) room.status = 'tersedia';
        } else if (tenant.status === 'menunggu') {
          tenant.tanggalKeluar = undefined;
          room.status = 'dipesan';
        } else {
          tenant.tanggalKeluar = undefined;
          room.status = 'terisi';
        }
        await room.save();
      }
    }

    await tenant.save();
    const fresh = await Tenant.findById(tenant._id).populate('roomId');
    res.json({ success: true, message: 'Data penghuni berhasil diperbarui', data: await toFrontendTenant(fresh) });
  } catch (error) {
    const statusCode = error.statusCode || (error.code === 11000 ? 409 : 400);
    res.status(statusCode).json({ success: false, message: error.message });
  }
};

exports.checkoutTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id).populate('roomId');
    if (!tenant || String(tenant.roomId?.ownerId) !== String(req.user._id)) return res.status(404).json({ success: false, message: 'Penghuni tidak ditemukan' });
    const tanggalKeluar = req.body.tanggalKeluar ? new Date(req.body.tanggalKeluar) : new Date();
    // Bandingkan per hari (UTC) supaya check-out di hari yang sama dengan
    // tanggal masuk tidak ditolak gara-gara jam/zona waktu.
    const hariKeluar = Number.isNaN(tanggalKeluar.getTime()) ? '' : tanggalKeluar.toISOString().slice(0, 10);
    const hariMasuk = tenant.tanggalMasuk ? new Date(tenant.tanggalMasuk).toISOString().slice(0, 10) : '';
    if (!hariKeluar || (hariMasuk && hariKeluar < hariMasuk)) {
      return res.status(400).json({ success: false, message: 'Tanggal keluar tidak valid' });
    }
    tenant.status = 'pindah';
    tenant.tanggalKeluar = tanggalKeluar;
    await tenant.save();
    // Tagihan yang belum lunas ikut dibatalkan: tidak dihitung di total
    // dan namanya hilang dari Perlu Ditagih.
    const tagihanDibatalkan = await batalkanTagihanBelumLunas(tenant._id);
    if (tenant.roomId) {
      const stillOccupied = await Tenant.exists({ roomId: tenant.roomId._id, status: { $in: ['aktif', 'menunggu'] }, _id: { $ne: tenant._id } });
      if (!stillOccupied && ['terisi', 'dipesan'].includes(tenant.roomId.status)) {
        tenant.roomId.status = 'tersedia';
        await tenant.roomId.save();
      }
    }
    res.json({
      success: true,
      message: tagihanDibatalkan
        ? `Penghuni ${tenant.namaLengkap} berhasil check-out. ${tagihanDibatalkan} tagihan belum bayar dibatalkan.`
        : `Penghuni ${tenant.namaLengkap} berhasil check-out`,
      data: await toFrontendTenant(tenant),
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Hapus permanen data penghuni yang sudah check-out (untuk data tes/salah
// input). Tagihan dan pembayaran penghuni itu ikut dihapus supaya tidak
// ada tagihan hantu yang menggelembungkan laporan; kamar baru bisa
// dihapus setelahnya. Penghuni aktif harus check-out dulu.
exports.deleteTenant = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    let namaPenghuni = '';
    await session.withTransaction(async () => {
      const tenant = await Tenant.findById(req.params.id).populate('roomId').session(session);
      if (!tenant || String(tenant.roomId?.ownerId) !== String(req.user._id)) {
        const error = new Error('Penghuni tidak ditemukan');
        error.statusCode = 404;
        throw error;
      }
      if (tenant.status === 'aktif') {
        const error = new Error('Penghuni masih aktif. Check-out dulu sebelum menghapus datanya.');
        error.statusCode = 400;
        throw error;
      }
      namaPenghuni = tenant.namaLengkap;
      const kamarDipesan = tenant.status === 'menunggu' ? tenant.roomId : null;
      const invoices = await Invoice.find({ tenantId: tenant._id }).select('_id').session(session);
      await Payment.deleteMany({
        $or: [{ tenantId: tenant._id }, { invoiceId: { $in: invoices.map((invoice) => invoice._id) } }]
      }).session(session);
      await Invoice.deleteMany({ tenantId: tenant._id }).session(session);
      if (tenant.userId) {
        await User.deleteOne({ _id: tenant.userId, role: 'penghuni' }).session(session);
      }
      await Tenant.deleteOne({ _id: tenant._id }).session(session);
      if (kamarDipesan && kamarDipesan.status === 'dipesan') {
        kamarDipesan.status = 'tersedia';
        await kamarDipesan.save({ session });
      }
    });
    res.json({ success: true, message: `Data penghuni ${namaPenghuni} beserta tagihan dan pembayarannya berhasil dihapus` });
  } catch (error) {
    res.status(error.statusCode || 400).json({ success: false, message: error.message });
  } finally {
    await session.endSession();
  }
};

exports.getMyTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ userId: req.user._id, status: { $in: ['aktif', 'menunggu'] } }).populate('roomId');
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    res.json({ success: true, message: 'Data penghuni berhasil dimuat', data: await toFrontendTenant(tenant) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};