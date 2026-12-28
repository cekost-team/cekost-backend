const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const Tenant = require('../models/Tenant');
const { batalkanTagihanPenghuniPindah } = require('../services/aktivasiPenghuni');

const monthRange = (period) => {
  if (/^\d{4}-\d{2}$/.test(period || '')) {
    const [year, month] = period.split('-').map(Number);
    return { start: new Date(year, month - 1, 1), end: new Date(year, month, 1) };
  }
  const year = Number(period) || new Date().getFullYear();
  return { start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1) };
};

exports.summary = async (req, res) => {
  try {
    const period = req.query.period || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const { start, end } = monthRange(period);
    const rooms = await Room.find({ ownerId: req.user._id });
    const roomIds = rooms.map((room) => room._id);
    await batalkanTagihanPenghuniPindah(roomIds);
    const invoices = await Invoice.find({ roomId: { $in: roomIds } });
    const payments = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] },
      tanggalBayar: { $gte: start, $lt: end }
    });
    const expenses = await Expense.find({ ownerId: req.user._id, tanggal: { $gte: start, $lt: end } });
    const totalPemasukan = payments.reduce((sum, payment) => sum + payment.nominal, 0);
    const totalPengeluaran = expenses.reduce((sum, expense) => sum + expense.nominal, 0);
    const occupiedRooms = rooms.filter((room) => room.status === 'terisi').length;
    const periodInvoices = invoices.filter((invoice) =>
      invoice.status !== 'dibatalkan' &&
      (period.length === 4
        ? invoice.periode.startsWith(period)
        : invoice.periode === period)
    );
    const collectibility = {
      totalCount: periodInvoices.length,
      targetTagihan: 0,
      tertagih: 0,
      sisaTertunggak: 0,
      persentaseTertagih: 0,
      buckets: {
        lunas: { count: 0, amount: 0 },
        sebagian: { count: 0, amount: 0 },
        belum_bayar: { count: 0, amount: 0 },
        telat: { count: 0, amount: 0 }
      }
    };

    for (const invoice of periodInvoices) {
      const nominal = Number(invoice.nominal) || 0;
      const terbayar = Number(invoice.jumlahTerbayar) || 0;
      const sisa = Math.max(0, nominal - terbayar);
      collectibility.targetTagihan += nominal;
      collectibility.tertagih += terbayar;
      collectibility.sisaTertunggak += sisa;

      const status = invoice.status === 'VERIFYING'
        ? terbayar > 0
          ? 'sebagian'
          : new Date(invoice.jatuhTempo) < new Date()
            ? 'telat'
            : 'belum_bayar'
        : invoice.status === 'belum bayar'
          ? 'belum_bayar'
          : invoice.status;
      const bucket = collectibility.buckets[status];
      if (bucket) {
        bucket.count += 1;
        bucket.amount += status === 'lunas' || status === 'sebagian' ? terbayar : sisa;
      }
    }

    collectibility.persentaseTertagih = collectibility.targetTagihan
      ? Math.round((collectibility.tertagih / collectibility.targetTagihan) * 100)
      : 0;

    // Pemasukan periode sebelumnya untuk angka pertumbuhan.
    const prevStart = new Date(start.getFullYear(), start.getMonth() - (period.length === 4 ? 12 : 1), 1);
    const prevPayments = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] },
      tanggalBayar: { $gte: prevStart, $lt: start }
    });
    const prevPemasukan = prevPayments.reduce((sum, payment) => sum + payment.nominal, 0);
    const prevPeriodLabel = period.length === 4
      ? `Tahun ${prevStart.getFullYear()}`
      : new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(prevStart);
    const growthPercent = prevPemasukan > 0
      ? Math.round(((totalPemasukan - prevPemasukan) / prevPemasukan) * 1000) / 10
      : null;

    res.json({
      success: true,
      data: {
        period,
        totalPemasukan,
        paymentCount: payments.length,
        prevPemasukan,
        prevPaymentCount: prevPayments.length,
        prevPeriodLabel,
        growthPercent,
        totalPengeluaran,
        expenseCount: expenses.length,
        netProfit: totalPemasukan - totalPengeluaran,
        profitMargin: totalPemasukan ? Math.round(((totalPemasukan - totalPengeluaran) / totalPemasukan) * 1000) / 10 : 0,
        occupancyPct: rooms.length ? Math.round((occupiedRooms / rooms.length) * 100) : 0,
        occupiedRooms,
        totalRooms: rooms.length,
        collectibility
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.monthlyIncome = async (req, res, next) => {
  try {
  const year = Number(req.query.year) || new Date().getFullYear();
  const rooms = await Room.find({ ownerId: req.user._id });
  const invoices = await Invoice.find({ roomId: { $in: rooms.map((room) => room._id) } });
  const payments = await Payment.find({
    invoiceId: { $in: invoices.map((invoice) => invoice._id) },
    status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] }
  });
  const expenses = await Expense.find({ ownerId: req.user._id });
  const labels = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
  const data = labels.map((label, index) => {
    const prefix = `${year}-${String(index + 1).padStart(2, '0')}`;
    return {
      month: index + 1,
      period: prefix,
      label,
      pemasukan: payments.filter((payment) => payment.tanggalBayar?.toISOString().slice(0, 7) === prefix).reduce((sum, payment) => sum + payment.nominal, 0),
      pengeluaran: expenses.filter((expense) => expense.tanggal?.toISOString().slice(0, 7) === prefix).reduce((sum, expense) => sum + expense.nominal, 0)
    };
  });
  res.json({ success: true, data });
  } catch (error) { next(error); }
};

exports.occupancy = async (req, res, next) => {
  try {
  const rooms = await Room.find({ ownerId: req.user._id });
  const occupied = rooms.filter((room) => room.status === 'terisi');
  const available = rooms.filter((room) => room.status === 'tersedia');
  const reserved = rooms.filter((room) => room.status === 'dipesan');
  const repair = rooms.filter((room) => room.status === 'perbaikan');
  res.json({ success: true, data: {
    period: req.query.period,
    totalRooms: rooms.length,
    occupiedCount: occupied.length,
    availableCount: available.length,
    reservedCount: reserved.length,
    repairCount: repair.length,
    occupancyPct: rooms.length ? Math.round(occupied.length / rooms.length * 100) : 0,
    availablePct: rooms.length ? Math.round(available.length / rooms.length * 100) : 0,
    repairPct: rooms.length ? Math.round(repair.length / rooms.length * 100) : 0,
    availableNumbers: available.map((room) => room.nomorKamar),
    fullRevenue: rooms.reduce((sum, room) => sum + room.harga, 0),
    vacantPotential: available.reduce((sum, room) => sum + room.harga, 0)
  } });
  } catch (error) { next(error); }
};

exports.expenses = async (req, res, next) => {
  try {
  const period = req.query.period || '';
  const prefix = /^\d{4}-\d{2}$/.test(period) ? period : String(new Date().getFullYear());
  const expenses = await Expense.find({ ownerId: req.user._id }).sort({ tanggal: -1 });
  const items = expenses.filter((expense) => expense.tanggal?.toISOString().slice(0, prefix.length) === prefix).map((expense) => ({
    id: expense._id,
    tanggal: expense.tanggal.toISOString().slice(0, 10),
    kategori: expense.kategori,
    jumlah: expense.nominal,
    keterangan: expense.deskripsi
  }));
  const total = items.reduce((sum, item) => sum + item.jumlah, 0);
  const knownCategories = ['Listrik','Air','Perbaikan','Kebersihan','Lainnya'];
  const normalizeCategory = (value) => {
    const found = knownCategories.find((kategori) => kategori.toLowerCase() === String(value || '').trim().toLowerCase());
    return found || 'Lainnya';
  };
  const categories = knownCategories.map((kategori) => {
    const jumlah = items.filter((item) => normalizeCategory(item.kategori) === kategori).reduce((sum, item) => sum + item.jumlah, 0);
    return { kategori, jumlah, persentase: total ? Math.round(jumlah / total * 100) : 0 };
  });
  res.json({ success: true, data: { period, total, items, categories } });
  } catch (error) { next(error); }
};

exports.createExpense = async (req, res) => {
  try {
    const nominal = Number(req.body.nominal ?? req.body.jumlah);
    const tanggal = req.body.tanggal ? new Date(req.body.tanggal) : new Date();
    const kategori = String(req.body.kategori || '').trim();
    if (!kategori) return res.status(400).json({ success: false, message: 'Kategori pengeluaran wajib diisi' });
    if (!Number.isFinite(nominal) || nominal <= 0) return res.status(400).json({ success: false, message: 'Nominal pengeluaran harus lebih dari Rp0' });
    if (Number.isNaN(tanggal.getTime())) return res.status(400).json({ success: false, message: 'Tanggal pengeluaran tidak valid' });
    let roomId;
    if (req.body.roomId) {
      const room = await Room.findOne({ _id: req.body.roomId, ownerId: req.user._id }).select('_id');
      if (!room) return res.status(404).json({ success: false, message: 'Kamar tidak ditemukan' });
      roomId = room._id;
    }
    const expense = await Expense.create({
      ownerId: req.user._id,
      kategori,
      nominal,
      tanggal,
      deskripsi: req.body.keterangan || req.body.deskripsi || kategori,
      roomId
    });
    res.status(201).json({ success: true, message: 'Pengeluaran berhasil dicatat', data: expense });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteExpense = async (req, res) => {
  try {
    const expense = await Expense.findOne({ _id: req.params.id, ownerId: req.user._id });
    if (!expense) return res.status(404).json({ success: false, message: 'Pengeluaran tidak ditemukan' });
    await Expense.deleteOne({ _id: expense._id });
    res.json({ success: true, message: 'Pengeluaran berhasil dihapus' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.tenantDashboard = async (req, res, next) => {
  try {
  const tenant = await Tenant.findOne({ userId: req.user._id, status: { $in: ['aktif', 'menunggu'] } })
    .populate({
      path: 'roomId',
      populate: {
        path: 'ownerId',
        select: 'nama namaKos telepon rekeningPembayaran qrisPembayaran'
      }
    });
  if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
  const invoice = await Invoice.findOne({ tenantId: tenant._id }).sort({ periode: -1 });
  const lastPaymentRecord = await Payment.findOne({
    tenantId: tenant._id,
    status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] }
  }).sort({ tanggalBayar: -1 });
  const room = tenant.roomId;
  const owner = room?.ownerId;
  res.json({ success: true, data: {
    room: { number: room?.nomorKamar, type: room?.tipe, floor: room?.lantai || 1, pricePerMonth: room?.harga, billingCycle: `Tiap tanggal ${tenant.tanggalJatuhTempo}`, entryDate: tenant.tanggalMasuk?.toISOString().slice(0, 10), status: tenant.status, utilitas: room?.utilitas || 'token', facilities: (Array.isArray(room?.fasilitas) ? room.fasilitas : []).map((facility) => typeof facility === 'string' ? { name: facility, extraPrice: 0, isCustom: false } : { name: facility?.name || '', extraPrice: Number(facility?.extraPrice) || 0, isCustom: Boolean(facility?.isCustom) }).filter((facility) => facility.name) },
    activeInvoice: invoice ? {
      id: invoice._id,
      period: invoice.periode,
      dueDate: invoice.jatuhTempo?.toISOString().slice(0, 10),
      amount: Math.max(0, invoice.nominal - invoice.jumlahTerbayar),
      status: invoice.status === 'VERIFYING' || invoice.status === 'belum bayar'
        ? invoice.jumlahTerbayar >= invoice.nominal
          ? 'lunas'
          : invoice.jumlahTerbayar > 0
            ? (new Date(invoice.jatuhTempo) < new Date() ? 'telat' : 'sebagian')
            : (new Date(invoice.jatuhTempo) < new Date() ? 'telat' : 'belum_bayar')
        : invoice.status,
      daysLate: invoice.jumlahTerbayar < invoice.nominal && new Date(invoice.jatuhTempo) < new Date()
        ? Math.ceil((new Date() - new Date(invoice.jatuhTempo)) / 86400000)
        : 0,
      includes: 'Sewa kamar'
    } : null,
    propertyName: owner?.namaKos || '',
    ownerName: owner?.nama || '',
    ownerPhone: owner?.telepon || '',
    paymentMethods: {
      bankAccounts: owner?.rekeningPembayaran || [],
      qrCode: owner?.qrisPembayaran || null
    },
    lastPayment: lastPaymentRecord ? {
      amount: lastPaymentRecord.nominal,
      date: lastPaymentRecord.tanggalBayar?.toISOString().slice(0, 10),
      method: lastPaymentRecord.metode
    } : null
  } });
  } catch (error) { next(error); }
};
