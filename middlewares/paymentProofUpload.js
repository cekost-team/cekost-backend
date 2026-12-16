const fs = require('fs');
const path = require('path');
const multer = require('multer');
const crypto = require('crypto');

const uploadDirectory = path.join(__dirname, '..', 'uploads', 'payment-proofs');
fs.mkdirSync(uploadDirectory, { recursive: true });

const extensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadDirectory),
    filename: (_req, file, callback) => {
      callback(null, `${crypto.randomBytes(24).toString('hex')}${extensions[file.mimetype] || ''}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!extensions[file.mimetype]) {
      return callback(new Error('Bukti harus berupa gambar JPG, PNG, atau WEBP.'));
    }
    callback(null, true);
  }
}).single('proofImage');

function uploadPaymentProof(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    const isSizeError = error.code === 'LIMIT_FILE_SIZE';
    const isFieldError = error.code === 'LIMIT_UNEXPECTED_FILE';
    return res.status(isSizeError ? 413 : 400).json({
      success: false,
      message: isSizeError
        ? 'Ukuran bukti pembayaran maksimal 5 MB.'
        : isFieldError
          ? 'Pilih satu file bukti pembayaran.'
          : error.message
    });
  });
}

module.exports = { uploadPaymentProof, uploadDirectory };
