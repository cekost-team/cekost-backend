const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/authMiddleware');
const dashboardController = require('../controllers/dashboardController');

router.use(protect);
router.use(authorize('pemilik'));
router.get('/summary', dashboardController.getSummary);

module.exports = router;