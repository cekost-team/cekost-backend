const mongoose = require('mongoose');

const bankAccountSchema = new mongoose.Schema({
    bankName: { type: String, required: true, trim: true, maxlength: 60 },
    accountNumber: { type: String, required: true, trim: true, maxlength: 40 },
    accountHolder: { type: String, required: true, trim: true, maxlength: 100 }
}, { _id: false });

const qrPaymentSchema = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 80, default: 'QR Pembayaran' },
    imageData: { type: String, maxlength: 700000, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
    nama: { type: String, required: true },
    namaKos: { type: String, trim: true, maxlength: 80 },
    rekeningPembayaran: { type: [bankAccountSchema], default: [] },
    qrisPembayaran: { type: qrPaymentSchema, default: null },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    telepon: { type: String },
    role: { 
        type: String, 
        enum: ['pemilik', 'penghuni'], 
        required: true 
    },
    isActive: { type: Boolean, default: true },
    emailVerified: { type: Boolean, default: true },
    otpHash: { type: String, default: null },
    otpExpiresAt: { type: Date, default: null },
    otpAttempts: { type: Number, default: 0 },
    otpLastSentAt: { type: Date, default: null },
    otpPurpose: { type: String, enum: ['verify', 'reset'], default: 'verify' }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);