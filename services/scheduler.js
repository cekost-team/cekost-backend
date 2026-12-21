// Penjadwal internal: memastikan tagihan bulanan terbit dan status telat
// diperbarui tanpa bergantung cron eksternal. Aman dijalankan berulang
// karena pembuatan tagihan memeriksa tagihan yang sudah ada.
const Invoice = require('../models/Invoice');
const Tenant = require('../models/Tenant');

async function runOverdueCheck() {
  const result = await Invoice.updateMany(
    { status: { $in: ['belum bayar', 'sebagian'] }, jatuhTempo: { $lt: new Date() } },
    { $set: { status: 'telat' } }
  );
  return result.modifiedCount;
}

async function runMonthlyGeneration(now = new Date()) {
  const tahun = now.getFullYear();
  const bulan = String(now.getMonth() + 1).padStart(2, '0');
  const periode = `${tahun}-${bulan}`;
  const activeTenants = await Tenant.find({ status: 'aktif' }).populate('roomId');
  let created = 0;
  for (const tenant of activeTenants) {
    if (!tenant.roomId) continue;
    const existing = await Invoice.findOne({ tenantId: tenant._id, periode });
    if (existing) continue;
    const jatuhTempo = new Date(Date.UTC(tahun, now.getMonth(), Math.min(28, tenant.tanggalJatuhTempo || 10), 12, 0, 0));
    try {
      await Invoice.create({
        tenantId: tenant._id,
        roomId: tenant.roomId._id,
        periode,
        nominal: tenant.hargaSewa || tenant.roomId.harga,
        jatuhTempo,
        jumlahTerbayar: 0,
        status: jatuhTempo < now ? 'telat' : 'belum bayar',
      });
      created += 1;
    } catch (error) {
      if (error.code !== 11000) throw error; // sudah dibuat proses lain
    }
  }
  return created;
}

function startScheduler() {
  const run = async () => {
    try {
      const created = await runMonthlyGeneration();
      const overdue = await runOverdueCheck();
      if (created || overdue) {
        console.log(`[scheduler] tagihan dibuat: ${created}, diubah telat: ${overdue}`);
      }
    } catch (error) {
      console.error('[scheduler] gagal:', error.message);
    }
  };
  run();
  // Cek tiap jam; pembuatan tagihan idempoten per periode.
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = { runOverdueCheck, runMonthlyGeneration, startScheduler };
