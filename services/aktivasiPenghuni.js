const Tenant = require('../models/Tenant');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');

// Aturan wajib bayar dulu: penghuni baru berstatus 'menunggu' dan kamarnya
// 'dipesan' sampai tagihan pertamanya lunas lewat pembayaran yang
// terverifikasi. Fungsi ini dipanggil setiap pembayaran terverifikasi
// (dicatat pemilik atau bukti disetujui) melunasi sebuah tagihan.
async function aktifkanPenghuniBilaLunas(invoice) {
  if (!invoice || invoice.jumlahTerbayar < invoice.nominal) return false;
  const tenant = await Tenant.findById(invoice.tenantId);
  if (!tenant || tenant.status !== 'menunggu') return false;
  tenant.status = 'aktif';
  await tenant.save();
  await Room.updateOne({ _id: tenant.roomId }, { $set: { status: 'terisi' } });
  return true;
}

// Check-out membatalkan tagihan yang belum lunas: tagihan itu tidak boleh
// lagi dihitung di total maupun muncul di Perlu Ditagih.
async function batalkanTagihanBelumLunas(tenantId) {
  const result = await Invoice.updateMany(
    { tenantId, status: { $in: ['belum bayar', 'sebagian', 'telat', 'VERIFYING'] } },
    { $set: { status: 'dibatalkan' } }
  );
  return result.modifiedCount || 0;
}

// Data lama: penghuni yang sudah pindah sebelum aturan ini ada masih
// menyisakan tagihan belum bayar yang ikut terhitung. Bersihkan sekali
// jalan setiap daftar/laporan pemilik dimuat.
async function batalkanTagihanPenghuniPindah(roomIds) {
  const moved = await Tenant.find({ roomId: { $in: roomIds }, status: 'pindah' }).select('_id').lean();
  if (!moved.length) return 0;
  const result = await Invoice.updateMany(
    {
      tenantId: { $in: moved.map((tenant) => tenant._id) },
      status: { $in: ['belum bayar', 'sebagian', 'telat', 'VERIFYING'] },
    },
    { $set: { status: 'dibatalkan' } }
  );
  return result.modifiedCount || 0;
}

module.exports = { aktifkanPenghuniBilaLunas, batalkanTagihanBelumLunas, batalkanTagihanPenghuniPindah };
