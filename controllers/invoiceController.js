const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');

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
  if (terbayar >= jumlah) status = 'lunas';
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
    sisa: Math.max(0, jumlah - terbayar),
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
    const tenant = await Tenant.findOne({ userId: req.user._id, status: 'aktif' });
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    const invoices = await Invoice.find({ tenantId: tenant._id }).sort({ periode: -1 });
    res.json({ success: true, message: 'Daftar tagihan penghuni berhasil dimuat', data: await Promise.all(invoices.map(toFrontendInvoice)) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
