// Penanganan error terpusat: semua error keluar sebagai JSON
// { success: false, message } supaya frontend selalu bisa menampilkannya.
const notFound = (req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan.' });
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Ukuran data terlalu besar. Kurangi ukuran foto/gambar lalu coba lagi.' });
  }
  if (err?.name === 'CastError') {
    return res.status(404).json({ success: false, message: 'Data tidak ditemukan.' });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ success: false, message: 'Data yang sama sudah ada (duplikat).' });
  }
  if (err?.name === 'ValidationError') {
    const message = Object.values(err.errors || {})[0]?.message || 'Data tidak valid.';
    return res.status(400).json({ success: false, message });
  }
  const status = Number(err?.status || err?.statusCode) || 500;
  if (status >= 500) console.error(err);
  return res.status(status).json({
    success: false,
    message: status >= 500 ? 'Terjadi kesalahan pada server. Silakan coba lagi.' : (err.message || 'Permintaan tidak valid.'),
  });
};

module.exports = { notFound, errorHandler };
