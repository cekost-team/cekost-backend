require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/db');
const { warmUp } = require('./services/paymentOcr');
const { startScheduler } = require('./services/scheduler');

const PORT = process.env.PORT || 5000;

if (!process.env.MONGO_URI) {
  console.error('MONGO_URI belum diisi. Salin .env.example menjadi .env lalu isi kredensial database tim.');
  process.exit(1);
}
if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET belum diisi di .env.');
  process.exit(1);
}

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server berjalan di port ${PORT}`);
    warmUp();
    startScheduler();
  });
});
