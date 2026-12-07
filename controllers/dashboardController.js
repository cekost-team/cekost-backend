const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Tenant = require('../models/Tenant');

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
    
    const tenants = await Tenant.find({ roomId: { $in: roomIds }, status: 'aktif' }).lean();
    const tenantMap = new Map(tenants.map(t => [t.roomId?.toString(), t]));
    
    const invoices = await Invoice.find({ roomId: { $in: roomIds } }).lean();
    const currentMonthInvoices = invoices.filter(inv => 
      inv.periode && inv.periode.startsWith(period)
    );
    
    const payments = await Payment.find({ 
      invoiceId: { $in: invoices.map(i => i._id) },
      tanggalBayar: { $gte: start, $lt: end }
    }).lean();
    
    // Occupancy
    const occupiedRooms = rooms.filter(r => r.status === 'terisi').length;
    const availableRooms = rooms.filter(r => r.status === 'tersedia').length;
    const occupancyPct = rooms.length ? Math.round((occupiedRooms / rooms.length) * 100) : 0;
    const emptyRooms = rooms.filter(r => r.status === 'tersedia').map(r => r.nomorKamar);
    
    // Income this month
    const incomeThisMonth = payments.reduce((sum, p) => sum + (p.nominal || 0), 0);
    const incomeTarget = 17000000;
    
    // Urgent invoices (overdue or partial)
    const urgentInvoices = currentMonthInvoices
      .filter(inv => inv.status === 'telat' || inv.status === 'sebagian' || inv.status === 'belum_bayar')
      .map(inv => {
        const tenant = tenantMap.get(inv.roomId?.toString());
        return {
          id: inv._id,
          tenantName: tenant?.nama || 'Unknown',
          roomNumber: inv.nomorKamar || '?',
          roomType: tenant?.kamarTipe || 'Standard',
          amount: inv.nominal - (inv.jumlahTerbayar || 0),
          totalAmount: inv.nominal,
          dueDate: inv.jatuhTempo?.toISOString?.().slice(0, 10) || inv.jatuhTempo,
          daysLate: inv.status === 'telat' ? Math.ceil((new Date() - new Date(inv.jatuhTempo)) / (1000*60*60*24)) : 0,
          status: inv.status,
          note: inv.keterangan || '',
        };
      })
      .sort((a, b) => b.daysLate - a.daysLate);
    
    const totalOverdue = urgentInvoices.reduce((sum, inv) => sum + inv.amount, 0);
    const pendingCount = urgentInvoices.length;
    
    // Recent payments (last 5)
    const recentPayments = payments
      .sort((a, b) => new Date(b.tanggalBayar) - new Date(a.tanggalBayar))
      .slice(0, 5)
      .map(p => {
        const inv = invoices.find(i => i._id.toString() === p.invoiceId?.toString());
        const tenant = inv ? tenantMap.get(inv.roomId?.toString()) : null;
        return {
          id: p._id,
          tenantName: tenant?.nama || 'Unknown',
          roomNumber: inv?.nomorKamar || '?',
          roomFloor: inv?.lantai || 1,
          amount: p.nominal,
          method: p.metode || 'Transfer',
          date: p.tanggalBayar?.toISOString?.() || p.tanggalBayar,
          status: 'lunas',
        };
      });
    
    // Room mosaic
    const roomMosaic = rooms.map(room => {
      const tenant = tenantMap.get(room._id.toString());
      const inv = currentMonthInvoices.find(i => i.roomId?.toString() === room._id.toString());
      return {
        number: room.nomorKamar,
        tenant: tenant?.nama || (room.status === 'tersedia' ? 'Siap Huni' : 'Unknown'),
        floor: room.lantai,
        type: room.tipe,
        price: room.harga,
        status: room.status === 'terisi' && inv ? inv.status : room.status,
        note: inv && inv.status !== 'lunas' ? `Sisa ${inv.nominal - (inv.jumlahTerbayar || 0)}` : '',
      };
    });
    
    // Income growth vs previous month
    const prevMonth = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    const prevMonthEnd = new Date(start.getFullYear(), start.getMonth(), 1);
    const prevPayments = await Payment.find({
      invoiceId: { $in: invoices.map(i => i._id) },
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
        roomMosaic,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};