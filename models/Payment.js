const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  kostId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  proofImageUrl: { type: String },
  imageHash: { type: String },
  expectedAmount: { type: Number, min: 0 },
  extractedData: {
    detectedAmount: { type: Number, default: null },
    isStatusSuccess: { type: Boolean, default: false },
    rawText: { type: String, default: '' }
  },
  systemValidationStatus: {
    type: String,
    enum: ['MATCHED', 'MISMATCH_AMOUNT', 'UNREADABLE'],
    default: 'UNREADABLE'
  },
  nominal: { type: Number, required: true },
  tanggalBayar: { type: Date, required: true },
  metode: { type: String, required: true },
  urlBukti: { type: String },
  buktiData: { type: String, select: false },
  status: {
    type: String,
    enum: ['PENDING_OWNER', 'APPROVED', 'REJECTED', 'menunggu_verifikasi', 'terverifikasi', 'ditolak'],
    default: 'terverifikasi'
  },
  rejectionReason: { type: String, trim: true, maxlength: 300 },
  catatan: { type: String, trim: true, maxlength: 500 },
  referensi: { type: String, trim: true, maxlength: 100 },
  verifiedAt: { type: Date },
  catatanVerifikasi: { type: String, trim: true, maxlength: 300 },
  diverifikasiOleh: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  diverifikasiPada: { type: Date },
  dicatatOleh: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

paymentSchema.index(
  { invoiceId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['menunggu_verifikasi', 'PENDING_OWNER'] } }
  }
);
paymentSchema.index(
  { imageHash: 1 },
  { unique: true, partialFilterExpression: { imageHash: { $type: 'string' } } }
);

module.exports = mongoose.model('Payment', paymentSchema);