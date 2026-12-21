const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/authMiddleware');
const roomController = require('../controllers/roomController');

router.use(protect);
router.get('/', authorize('pemilik'), roomController.getRooms);
router.get('/:id', authorize('pemilik'), roomController.getRoom);
router.post('/', authorize('pemilik'), roomController.createRoom);
router.put('/:id', authorize('pemilik'), roomController.updateRoom);
router.delete('/:id', authorize('pemilik'), roomController.deleteRoom);

module.exports = router;