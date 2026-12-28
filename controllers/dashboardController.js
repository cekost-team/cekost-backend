const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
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

const getCurrentMonthPrefix = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

exports.getSummary = async (req, res) => {
  try {
    const period = req.query.period || getCurrentMonthPrefix();
    const { start, end } = monthRange(period);
    
    const rooms = await Room.find({ ownerId: req.user._id }).lean();
    const roomIds = rooms.map((room) => room._id);
    await batalkanTagihanPenghuniPindah(roomIds);
    const roomMap = new Map(rooms.map((room) => [room._id.toString(), room]));
    
    const tenants = await Tenant.find({ roomId: { $in: roomIds } }).lean();
    const tenantById = new Map(tenants.map((tenant) => [tenant._id.toString(), tenant]));
    const tenantMap = new Map(tenants.filter((t) => ['aktif', 'menunggu'].includes(t.status)).map((tenant) => [tenant.roomId?.toString(), tenant]));
    
    const invoices = await Invoice.find({ roomId: { $in: roomIds } }).lean();
    const currentMonthInvoices = invoices.filter(inv => 
      inv.periode && inv.periode.startsWith(period)
    );
    
    const payments = await Payment.find({ 
      invoiceId: { $in: invoices.map(i => i._id) },
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] },
      tanggalBayar: { $gte: start, $lt: end }
    }).lean();
    
    // Occupancy
    const occupiedRooms = rooms.filter(r => r.status === 'terisi').length;
    const availableRooms = rooms.filter(r => r.status === 'tersedia').length;
    const occupancyPct = rooms.length ? Math.round((occupiedRooms / rooms.length) * 100) : 0;
    const emptyRooms = rooms.filter(r => r.status === 'tersedia').map(r => r.nomorKamar);
    
    // Income this month
    const incomeThisMonth = payments.reduce((sum, p) => sum + (p.nominal || 0), 0);
    const incomeTarget = rooms.reduce((sum, room) => sum + (room.harga || 0), 0); // target = total harga semua kamar
    
    // Urgent invoices (overdue or partial)
    const getInvoiceStatus = (invoice) => {
      if (invoice.status === 'dibatalkan') return 'dibatalkan';
      if (invoice.jumlahTerbayar >= invoice.nominal) return 'lunas';
      if (new Date(invoice.jatuhTempo) < new Date()) return 'telat';
      if (invoice.jumlahTerbayar > 0) return 'sebagian';
      return 'belum_bayar';
    };

    const urgentInvoices = invoices
      .map((inv) => {
        const tenant = tenantById.get(inv.tenantId?.toString()) || tenantMap.get(inv.roomId?.toString());
        const room = roomMap.get(inv.roomId?.toString());
        const status = getInvoiceStatus(inv);
        if (status === 'lunas' || status === 'dibatalkan') return null;
        // Penghuni yang sudah pindah tidak ditagih lagi.
        if (tenant?.status === 'pindah') return null;
        return {
          id: inv._id,
          tenantName: tenant?.namaLengkap || '-',
          tenantNama: tenant?.namaLengkap || '-',
          tenantPhone: tenant?.telepon || '',
          noHp: tenant?.telepon || '',
          roomNumber: room?.nomorKamar || '?',
          roomType: room?.tipe || 'Standard',
          amount: inv.nominal - (inv.jumlahTerbayar || 0),
          totalAmount: inv.nominal,
          dueDate: inv.jatuhTempo?.toISOString?.().slice(0, 10) || inv.jatuhTempo,
          periode: inv.periode,
          daysLate: status === 'telat' ? Math.max(1, Math.ceil((new Date() - new Date(inv.jatuhTempo)) / (1000*60*60*24))) : 0,
          status,
          note: '',
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.daysLate - a.daysLate);
    
    // Perlu Ditagih = semua tagihan belum lunas, termasuk yang belum
    // jatuh tempo (mis. tagihan pertama penghuni baru jatuh tempo bulan
    // depan), bukan hanya yang sudah telat.
    const totalOverdue = urgentInvoices.reduce((sum, inv) => sum + inv.amount, 0);
    const pendingCount = urgentInvoices.length;
    
    // Recent payments (last 5)
    const recentPaymentRecords = await Payment.find({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] }
    })
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(5)
      .lean();
    const recentPayments = recentPaymentRecords.map(p => {
        const inv = invoices.find(i => i._id.toString() === p.invoiceId?.toString());
        const tenant = inv ? (tenantById.get(inv.tenantId?.toString()) || tenantMap.get(inv.roomId?.toString())) : null;
        const room = inv ? roomMap.get(inv.roomId?.toString()) : null;
        return {
          id: p._id,
          tenantName: tenant?.namaLengkap || '-',
          roomNumber: room?.nomorKamar || '?',
          roomFloor: room?.lantai || 1,
          amount: p.nominal,
          method: p.metode || 'Transfer',
          date: p.createdAt?.toISOString?.() || p.tanggalBayar?.toISOString?.() || p.tanggalBayar,
          status: 'lunas',
        };
      });

    const pendingPaymentProofs = await Payment.countDocuments({
      invoiceId: { $in: invoices.map((invoice) => invoice._id) },
      status: { $in: ['PENDING_OWNER', 'menunggu_verifikasi'] }
    });
    
    // Room mosaic
    const roomMosaic = rooms.map(room => {
      const tenant = tenantMap.get(room._id.toString());
      const inv = currentMonthInvoices.find(i => i.roomId?.toString() === room._id.toString());
      const invoiceStatus = inv ? getInvoiceStatus(inv) : null;
      return {
        number: room.nomorKamar,
        tenant: tenant?.namaLengkap || (room.status === 'tersedia' ? 'Siap Huni' : '-'),
        floor: room.lantai,
        type: room.tipe,
        price: room.harga,
        status: room.status === 'terisi' && invoiceStatus ? invoiceStatus : room.status,
        note: inv && invoiceStatus !== 'lunas' && invoiceStatus !== 'dibatalkan' ? `Sisa Rp${(inv.nominal - (inv.jumlahTerbayar || 0)).toLocaleString('id-ID')}` : '',
      };
    });
    
    // Income growth vs previous month
    const prevMonth = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    const prevMonthEnd = new Date(start.getFullYear(), start.getMonth(), 1);
    const prevPayments = await Payment.find({
      invoiceId: { $in: invoices.map(i => i._id) },
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] },
      tanggalBayar: { $gte: prevMonth, $lt: prevMonthEnd }
    }).lean();
    const prevIncome = prevPayments.reduce((sum, p) => sum + (p.nominal || 0), 0);
    const incomeGrowth = prevIncome > 0 
      ? `${incomeThisMonth >= prevIncome ? '+' : ''}${Math.round(((incomeThisMonth - prevIncome) / prevIncome) * 100)}%`
      : '+0%';

    res.json({
      success: true,
      data: {
        occupancy: {
          occupied: occupiedRooms,
          available: availableRooms,
          total: rooms.length,
          percentage: occupancyPct,
          emptyRooms,
        },
        incomeThisMonth,
        incomeGrowth,
        incomeTarget,
        totalOverdue,
        overdueCount: pendingCount,
        urgentInvoices,
        recentPayments,
        pendingPaymentProofs,
        roomMosaic,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};