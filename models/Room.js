const mongoose = require('mongoose');

const facilitySchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    extraPrice: { type: Number, default: 0, min: 0 },
    isCustom: { type: Boolean, default: false }
}, { _id: false });

const roomSchema = new mongoose.Schema({
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    nomorKamar: { type: String, required: true },
    tipe: { type: String, required: true },
    lantai: { type: Number, default: 1 },
    ukuran: { type: String },
    deposit: { type: Number, default: 0 },
    utilitas: { type: String, default: 'token' },
    hargaDasar: { type: Number, min: 0 },
    harga: { type: Number, required: true },
    fasilitas: { type: [facilitySchema], default: [] },
    status: { 
        type: String, 
        enum: ['tersedia', 'dipesan', 'terisi', 'perbaikan'], 
        default: 'tersedia' 
    },
    catatan: { type: String },
    photos: [{ type: String }] 
}, { timestamps: true });

roomSchema.pre('init', function (data) {
    if (Array.isArray(data.fasilitas)) {
        data.fasilitas = data.fasilitas.map((facility) =>
            typeof facility === 'string'
                ? { name: facility, extraPrice: 0, isCustom: false }
                : facility
        );
    }
});

// Aturan bisnis: Nomor kamar harus unik dalam satu kos
roomSchema.index({ ownerId: 1, nomorKamar: 1 }, { unique: true });

module.exports = mongoose.model('Room', roomSchema);