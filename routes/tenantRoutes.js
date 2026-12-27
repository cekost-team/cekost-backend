const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/authMiddleware');
const tenantController = require('../controllers/tenantController');

router.use(protect);
router.get('/me', tenantController.getMyTenant);
router.get('/', authorize('pemilik'), tenantController.getTenants);
router.get('/:id', authorize('pemilik'), tenantController.getTenant);
router.post('/', authorize('pemilik'), tenantController.createTenant);
router.put('/:id', authorize('pemilik'), tenantController.updateTenant);
router.post('/:id/checkout', authorize('pemilik'), tenantController.checkoutTenant);
router.delete('/:id', authorize('pemilik'), tenantController.deleteTenant);

module.exports = router;