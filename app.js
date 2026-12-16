const express = require('express');
const cors = require('cors');

const app = express();

// Middleware Global
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Routes Bagian Kamu (Zidan)
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/rooms', require('./routes/roomRoutes'));
app.use('/api/tenants', require('./routes/tenantRoutes'));
app.use('/api/dashboard', require('./routes/dashboardRoutes'));

// Routes Bagian Riki
app.use('/api/invoices', require('./routes/invoiceRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/jobs', require('./routes/jobRoutes'));
app.use('/api/reports', require('./routes/reportRoutes'));
app.use('/api/tenant/dashboard', require('./routes/tenantDashboardRoutes'));

// Root endpoint test
app.get('/', (req, res) => {
  res.json({ success: true, message: 'API CeKost Aktif' });
});

module.exports = app;