const express = require('express');
const router = express.Router();
const { createPayment, submitPaymentProof } = require('../controllers/paymentController');
const { protect, authorize } = require('../middlewares/authMiddleware');
const { uploadPaymentProof } = require('../middlewares/paymentProofUpload');
const invoiceController = require('../controllers/invoiceController');

// POST /api/invoices/:id/payments
router.use(protect);
router.get('/me', invoiceController.getMyInvoices);
router.get('/', authorize('pemilik'), invoiceController.getInvoices);
router.post('/generate', authorize('pemilik'), invoiceController.generateInvoices);
router.get('/:id', invoiceController.getInvoice);
router.post('/:id/payments', authorize('pemilik'), createPayment);
router.post('/:id/payment-proofs', authorize('penghuni'), uploadPaymentProof, submitPaymentProof);

module.exports = router;