const express = require('express');
const router = express.Router();
const { getAllPayments } = require('../controllers/paymentController');
const { protect, authorize } = require('../middlewares/authMiddleware');
const Tenant = require('../models/Tenant');
const Payment = require('../models/Payment');

// GET /api/payments
router.get('/', protect, authorize('pemilik'), getAllPayments);
router.get('/me', protect, async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ userId: req.user._id });
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    const payments = await Payment.find({ tenantId: tenant._id }).populate('invoiceId').sort({ tanggalBayar: -1 });
    res.json({
      success: true,
      message: 'Riwayat pembayaran berhasil dimuat',
      data: payments.map((payment) => ({
        id: payment._id,
        invoiceId: payment.invoiceId?._id,
        periode: payment.invoiceId?.periode,
        tanggal: payment.tanggalBayar,
        jumlah: payment.nominal,
        metode: payment.metode,
        status: payment.invoiceId?.status
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;    