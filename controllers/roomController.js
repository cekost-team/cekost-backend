const Room = require('../models/Room');
const Tenant = require('../models/Tenant');

const toFrontendRoom = async (room) => {
  const tenant = await Tenant.findOne({ roomId: room._id, status: 'aktif' });
  return {
    id: room._id,
    nomor: room.nomorKamar,
    tipe: room.tipe,
    lantai: Number(room.lantai) || 1,
    ukuran: room.ukuran || '',
    harga: room.harga,
    deposit: room.deposit || 0,
    utilitas: room.utilitas || 'token',
    fasilitas: room.fasilitas || [],
    status: room.status,
    catatan: room.catatan || '',
    penghuni: tenant ? tenant.namaLengkap : null
  };
};

exports.getRooms = async (req, res) => {
  try {
    const rooms = await Room.find({ ownerId: req.user._id }).sort({ nomorKamar: 1 });
    const data = await Promise.all(rooms.map(toFrontendRoom));
    res.json({ success: true, message: 'Daftar kamar berhasil dimuat', data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getRoom = async (req, res) => {
  try {
    const room = await Room.findOne({ _id: req.params.id, ownerId: req.user._id });
    if (!room) return res.status(404).json({ success: false, message: 'Kamar tidak ditemukan' });
    res.json({ success: true, message: 'Detail kamar berhasil dimuat', data: await toFrontendRoom(room) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createRoom = async (req, res) => {
  try {
    const room = await Room.create({
      ownerId: req.user._id,
      nomorKamar: req.body.nomor,
      tipe: req.body.tipe,
      lantai: req.body.lantai,
      ukuran: req.body.ukuran,
      harga: req.body.harga,
      deposit: req.body.deposit,
      utilitas: req.body.utilitas,
      fasilitas: req.body.fasilitas || [],
      status: req.body.status || 'tersedia',
      catatan: req.body.catatan
    });
    res.status(201).json({ success: true, message: 'Kamar baru berhasil ditambahkan', data: await toFrontendRoom(room) });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ success: false, message: 'Nomor kamar sudah terdaftar' });
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateRoom = async (req, res) => {
  try {
    const room = await Room.findOne({ _id: req.params.id, ownerId: req.user._id });
    if (!room) return res.status(404).json({ success: false, message: 'Kamar tidak ditemukan' });
    const allowed = ['nomorKamar', 'tipe', 'lantai', 'ukuran', 'harga', 'deposit', 'utilitas', 'fasilitas', 'status', 'catatan'];
    allowed.forEach((key) => {
      if (key === 'nomorKamar' && req.body.nomor !== undefined) room.nomorKamar = req.body.nomor;
      else if (req.body[key] !== undefined) room[key] = req.body[key];
    });
    await room.save();
    res.json({ success: true, message: 'Data kamar berhasil diperbarui', data: await toFrontendRoom(room) });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteRoom = async (req, res) => {
  try {
    const room = await Room.findOne({ _id: req.params.id, ownerId: req.user._id });
    if (!room) return res.status(404).json({ success: false, message: 'Kamar tidak ditemukan' });
    if (room.status === 'terisi') return res.status(400).json({ success: false, message: 'Kamar yang sedang terisi tidak dapat dihapus' });
    await Room.deleteOne({ _id: room._id });
    res.json({ success: true, message: `Kamar ${room.nomorKamar} berhasil dihapus`, data: { id: room._id } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};