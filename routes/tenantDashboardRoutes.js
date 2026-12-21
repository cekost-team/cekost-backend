const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/authMiddleware');
const { tenantDashboard } = require('../controllers/reportController');

router.get('/', protect, authorize('penghuni'), tenantDashboard);

module.exports = router;
