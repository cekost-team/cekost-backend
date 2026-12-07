const mongoose = require('mongoose');
const Tenant = require('../models/Tenant');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const User = require('../models/User');
const bcrypt = require('bcryptjs');

const toFrontendTenant = async (tenant) => {
  await tenant.populate('roomId');
  const room = tenant.roomId;
  const latest = await Invoice.findOne({ tenantId: tenant._id }).sort({ periode: -1 });
  const statusMap = { 'belum bayar': 'belum_bayar', lunas: 'lunas', sebagian: 'sebagian', telat: 'telat' };
  return {
    id: tenant._id,
    userId: tenant.userId,
    nama: tenant.namaLengkap,
    noHp: tenant.telepon,
    kamarId: room?._id,
    kamarNomor: room?.nomorKamar,
    lantai: room?.lantai || 1,
    kamarTipe: room?.tipe,
    tanggalMasuk: tenant.tanggalMasuk?.toISOString().slice(0, 10),
    tanggalKeluar: tenant.tanggalKeluar?.toISOString().slice(0, 10) || null,
    jatuhTempo: tenant.tanggalJatuhTempo,
    deposit: tenant.deposit,
    hargaSewa: room?.harga || 0,
    status: tenant.status,
    tagihanTerbaru: latest ? {
      periode: latest.periode,
      status: statusMap[latest.status] || latest.status,
      nominal: Math.max(0, latest.nominal - latest.jumlahTerbayar),
      keterangan: latest.status
    } : null
  };
};

exports.getTenants = async (req, res) => {
  try {
    const tenants = await Tenant.find().populate('roomId').sort({ namaLengkap: 1 });
    const owned = tenants.filter((item) => String(item.roomId?.ownerId) === String(req.user._id));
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

      [tenant] = await Tenant.create([{
        userId,
        roomId: room._id,
        namaLengkap: req.body.nama,
        telepon: req.body.noHp,
        tanggalMasuk: req.body.tanggalMasuk,
        tanggalJatuhTempo: Number(req.body.jatuhTempo || req.body.tanggalJatuhTempo) || 5,
        deposit: req.body.deposit || 0,
        status: 'aktif'
      }], { session });

      room.status = 'terisi';
      await room.save({ session });
    });
    res.status(201).json({ success: true, message: 'Penghuni baru berhasil ditambahkan', data: await toFrontendTenant(tenant) });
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
    if (req.body.nama !== undefined) tenant.namaLengkap = req.body.nama;
    if (req.body.noHp !== undefined) tenant.telepon = req.body.noHp;
    if (req.body.tanggalMasuk !== undefined) tenant.tanggalMasuk = req.body.tanggalMasuk;
    if (req.body.jatuhTempo !== undefined || req.body.tanggalJatuhTempo !== undefined) {
      tenant.tanggalJatuhTempo = Number(req.body.jatuhTempo || req.body.tanggalJatuhTempo);
    }
    if (req.body.deposit !== undefined) tenant.deposit = req.body.deposit;
    await tenant.save();
    res.json({ success: true, message: 'Data penghuni berhasil diperbarui', data: await toFrontendTenant(tenant) });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.checkoutTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id).populate('roomId');
    if (!tenant || String(tenant.roomId?.ownerId) !== String(req.user._id)) return res.status(404).json({ success: false, message: 'Penghuni tidak ditemukan' });
    tenant.status = 'pindah';
    tenant.tanggalKeluar = req.body.tanggalKeluar ? new Date(req.body.tanggalKeluar) : new Date();
    await tenant.save();
    if (tenant.roomId) {
      tenant.roomId.status = 'tersedia';
      await tenant.roomId.save();
    }
    res.json({ success: true, message: `Penghuni ${tenant.namaLengkap} berhasil check-out`, data: await toFrontendTenant(tenant) });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getMyTenant = async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ userId: req.user._id, status: 'aktif' }).populate('roomId');
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    res.json({ success: true, message: 'Data penghuni berhasil dimuat', data: await toFrontendTenant(tenant) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};