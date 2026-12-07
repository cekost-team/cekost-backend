const express = require('express');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const { tenantDashboard } = require('../controllers/reportController');

router.get('/', protect, tenantDashboard);

module.exports = router;
