const Room = require('../models/Room');
const Tenant = require('../models/Tenant');

const normalizeFacilities = (facilities) => {
  if (!Array.isArray(facilities)) return [];

  const seen = new Set();
  return facilities.reduce((result, facility) => {
    const name = typeof facility === 'string'
      ? facility.trim()
      : typeof facility?.name === 'string'
        ? facility.name.trim()
        : '';
    if (!name || seen.has(name.toLowerCase())) return result;
    seen.add(name.toLowerCase());

    const parsedPrice = Number(typeof facility === 'string' ? 0 : facility.extraPrice);
    result.push({
      name,
      extraPrice: Number.isFinite(parsedPrice) ? Math.max(0, parsedPrice) : 0,
      isCustom: typeof facility === 'string' ? false : Boolean(facility.isCustom)
    });
    return result;
  }, []);
};

const nonNegativeNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

const normalizePhotos = (photos) => {
  if (!Array.isArray(photos)) return [];
  return photos
    .filter((photo) => typeof photo === 'string' && /^data:image\/(?:jpeg|png|webp);base64,/.test(photo) && photo.length <= 900000)
    .slice(0, 8);
};

const utilityFlatFee = (utilitas) => utilitas === 'iuran' ? 75000 : 0;

const calculateMonthlyRent = (baseRent, utilitas, facilities) =>
  nonNegativeNumber(baseRent) +
  utilityFlatFee(utilitas) +
  facilities.reduce((total, facility) => total + facility.extraPrice, 0);

const toFrontendRoom = async (room) => {
  const tenant = await Tenant.findOne({ roomId: room._id, status: { $in: ['aktif', 'menunggu'] } });
  return {
    id: room._id,
    nomor: room.nomorKamar,
    tipe: room.tipe,
    lantai: Number(room.lantai) || 1,
    ukuran: room.ukuran || '',
    harga: calculateMonthlyRent(Number(room.hargaDasar ?? room.harga) || 0, room.utilitas || 'token', normalizeFacilities(room.fasilitas)),
    hargaDasar: Number(room.hargaDasar ?? room.harga) || 0,
    deposit: room.deposit || 0,
    utilitas: room.utilitas || 'token',
    fasilitas: normalizeFacilities(room.fasilitas),
    status: room.status,
    catatan: room.catatan || '',
    photos: Array.isArray(room.photos) ? room.photos : [],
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
    const utilitas = req.body.utilitas || 'token';
    const fasilitas = normalizeFacilities(req.body.fasilitas);
    const hargaDasar = nonNegativeNumber(req.body.hargaDasar ?? req.body.harga);
    const room = await Room.create({
      ownerId: req.user._id,
      nomorKamar: req.body.nomor,
      tipe: req.body.tipe,
      lantai: req.body.lantai,
      ukuran: req.body.ukuran,
      hargaDasar,
      harga: calculateMonthlyRent(hargaDasar, utilitas, fasilitas),
      deposit: req.body.deposit,
      utilitas,
      fasilitas,
      status: ['tersedia', 'perbaikan'].includes(req.body.status) ? req.body.status : 'tersedia',
      catatan: req.body.catatan,
      photos: normalizePhotos(req.body.photos)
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
    const allowed = ['nomorKamar', 'tipe', 'lantai', 'ukuran', 'deposit', 'status', 'catatan'];
    allowed.forEach((key) => {
      if (key === 'nomorKamar' && req.body.nomor !== undefined) room.nomorKamar = req.body.nomor;
      else if (req.body[key] !== undefined) room[key] = req.body[key];
    });

    const utilitas = req.body.utilitas ?? room.utilitas;
    const fasilitas = req.body.fasilitas !== undefined
      ? normalizeFacilities(req.body.fasilitas)
      : normalizeFacilities(room.fasilitas);
    const hargaDasar = nonNegativeNumber(
      req.body.hargaDasar ?? req.body.harga ?? room.hargaDasar ?? room.harga
    );

    if (req.body.photos !== undefined) room.photos = normalizePhotos(req.body.photos);

    // Kamar yang masih dihuni tidak boleh diubah jadi tersedia/perbaikan.
    const activeTenant = await Tenant.findOne({ roomId: room._id, status: { $in: ['aktif', 'menunggu'] } });
    if (activeTenant) {
      // Kamar penghuni menunggu tetap dipesan, belum terisi.
      room.status = activeTenant.status === 'menunggu' ? 'dipesan' : 'terisi';
    } else if (room.status === 'terisi' || room.status === 'dipesan') {
      room.status = 'tersedia';
    }

    room.utilitas = utilitas;
    room.fasilitas = fasilitas;
    room.hargaDasar = hargaDasar;
    room.harga = calculateMonthlyRent(hargaDasar, utilitas, fasilitas);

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
    if (room.status === 'dipesan') return res.status(400).json({ success: false, message: 'Kamar sedang dipesan penghuni yang menunggu pembayaran dan tidak dapat dihapus' });
    const activeTenant = await Tenant.findOne({ roomId: room._id, status: { $in: ['aktif', 'menunggu'] } });
    if (activeTenant) return res.status(400).json({ success: false, message: 'Kamar masih dihuni penghuni aktif dan tidak dapat dihapus' });
    const Invoice = require('../models/Invoice');
    if (await Invoice.exists({ roomId: room._id })) {
      return res.status(400).json({ success: false, message: 'Kamar punya riwayat tagihan dan tidak dapat dihapus. Untuk data tes/salah input, hapus dulu data penghuninya di Riwayat Pindah (tagihannya ikut terhapus), baru hapus kamarnya.' });
    }
    if (await Tenant.exists({ roomId: room._id })) {
      return res.status(400).json({ success: false, message: 'Kamar masih punya data penghuni. Hapus dulu data penghuninya di Riwayat Pindah, baru hapus kamarnya.' });
    }
    await Room.deleteOne({ _id: room._id });
    res.json({ success: true, message: `Kamar ${room.nomorKamar} berhasil dihapus`, data: { id: room._id } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};