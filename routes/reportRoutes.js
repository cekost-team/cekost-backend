const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/authMiddleware');
const reportController = require('../controllers/reportController');

router.use(protect);
router.get('/summary', authorize('pemilik'), reportController.summary);
router.get('/monthly-income', authorize('pemilik'), reportController.monthlyIncome);
router.get('/occupancy', authorize('pemilik'), reportController.occupancy);
router.get('/expenses', authorize('pemilik'), reportController.expenses);
router.post('/expenses', authorize('pemilik'), reportController.createExpense);
router.delete('/expenses/:id', authorize('pemilik'), reportController.deleteExpense);

module.exports = router;
