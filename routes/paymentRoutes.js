const express = require('express');
const router = express.Router();
const {
  getAllPayments,
  getPendingPaymentProofs,
  getPaymentProof,
  getMyPaymentSubmissions,
  reviewPaymentProof,
  approvePayment,
  rejectPayment,
  getPaymentsByKost,
  submitPaymentProof
} = require('../controllers/paymentController');
const { protect, authorize } = require('../middlewares/authMiddleware');
const { uploadPaymentProof } = require('../middlewares/paymentProofUpload');
const { addClient } = require('../services/paymentEvents');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const Payment = require('../models/Payment');

// GET /api/payments/stream?token=... (SSE real-time notification untuk pemilik)
router.get('/stream', async (req, res) => {
  try {
    const token = req.query.token;
    if (!token) return res.status(401).end();

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('role');
    if (!user || user.role !== 'pemilik') return res.status(403).end();

    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    res.write('event: ready\ndata: {}\n\n');

    const removeClient = addClient(user._id, res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* koneksi sudah tertutup */
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      removeClient();
      res.end();
    });
  } catch {
    res.status(401).end();
  }
});

// GET /api/payments
router.get('/', protect, authorize('pemilik'), getAllPayments);
router.post('/upload', protect, authorize('penghuni'), uploadPaymentProof, submitPaymentProof);
router.get('/kost/:kostId', protect, authorize('pemilik'), getPaymentsByKost);
router.get('/pending-proofs', protect, authorize('pemilik'), getPendingPaymentProofs);
router.get('/:id/proof', protect, authorize('pemilik'), getPaymentProof);
router.get('/me/submissions', protect, authorize('penghuni'), getMyPaymentSubmissions);
router.patch('/:id/approve', protect, authorize('pemilik'), approvePayment);
router.patch('/:id/reject', protect, authorize('pemilik'), rejectPayment);
router.patch('/:id/review', protect, authorize('pemilik'), reviewPaymentProof);
router.get('/me', protect, authorize('penghuni'), async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ userId: req.user._id, status: 'aktif' });
    if (!tenant) return res.status(404).json({ success: false, message: 'Data penghuni tidak ditemukan' });
    const payments = await Payment.find({
      tenantId: tenant._id,
      status: { $nin: ['PENDING_OWNER', 'REJECTED', 'menunggu_verifikasi', 'ditolak'] }
    }).populate('invoiceId').sort({ tanggalBayar: -1 });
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