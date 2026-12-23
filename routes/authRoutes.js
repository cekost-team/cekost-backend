const express = require('express');
const router = express.Router();
const { register, login, getMe, updateMe, verifyOtp, resendOtp } = require('../controllers/authController');
const { protect } = require('../middlewares/authMiddleware');

router.post('/register', register);
router.post('/login', login);
router.post('/verify-otp', verifyOtp);
router.post('/resend-otp', resendOtp);
router.get('/me', protect, getMe);
router.put('/me', protect, updateMe);

module.exports = router;