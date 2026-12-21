require('dotenv').config();
const mongoose = require('mongoose');
const Tenant = require('../models/Tenant');
const Invoice = require('../models/Invoice');

const NOMINAL = 2000;

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  const tenant = await Tenant.findOne({ userId: { $exists: true }, status: 'aktif' });
  if (!tenant) throw new Error('Tidak ada penghuni aktif dengan akun login.');

  const now = new Date();
  const periode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const jatuhTempo = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

  const invoice = await Invoice.findOneAndUpdate(
    { tenantId: tenant._id, periode },
    {
      $set: {
        roomId: tenant.roomId,
        nominal: NOMINAL,
        jumlahTerbayar: 0,
        jatuhTempo,
        status: 'belum bayar'
      }
    },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
  );

  console.log(`Tagihan testing dibuat: ${invoice.periode} | ${tenant.namaLengkap} | Rp${invoice.nominal} | id=${invoice._id}`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
