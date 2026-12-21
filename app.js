const express = require('express');
const cors = require('cors');
const { notFound, errorHandler } = require('./middlewares/errorHandler');

const app = express();

// CORS: batasi ke origin frontend dari env CORS_ORIGINS (pisah koma).
// Tanpa env (pengembangan lokal) semua origin diizinkan.
const allowedOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin tidak diizinkan oleh CORS.'));
  },
}));
// Foto kamar dikirim sebagai data URL terkompresi dari frontend,
// jadi batas JSON perlu lebih besar dari 2mb.
app.use(express.json({ limit: '10mb' }));

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/rooms', require('./routes/roomRoutes'));
app.use('/api/tenants', require('./routes/tenantRoutes'));
app.use('/api/dashboard', require('./routes/dashboardRoutes'));
app.use('/api/invoices', require('./routes/invoiceRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/jobs', require('./routes/jobRoutes'));
app.use('/api/reports', require('./routes/reportRoutes'));
app.use('/api/tenant/dashboard', require('./routes/tenantDashboardRoutes'));

app.get('/', (req, res) => {
  res.json({ success: true, message: 'API CeKost Aktif' });
});
app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'OK', data: { status: 'ok' } });
});

app.use(notFound);
app.use(errorHandler);

module.exports = app;
