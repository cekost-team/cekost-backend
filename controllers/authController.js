const User = require('../models/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const publicRole = (role) => role === 'pemilik' ? 'owner' : role === 'penghuni' ? 'tenant' : role;
const publicUser = (user) => ({
    id: user._id,
    name: user.nama,
    namaKos: user.namaKos || '',
    email: user.email,
    phone: user.telepon || '',
    rekeningPembayaran: user.rekeningPembayaran || [],
    qrisPembayaran: user.qrisPembayaran || null,
    role: publicRole(user.role)
});

// Fungsi helper untuk generate JWT Token
const generateToken = (id, role) => {
    return jwt.sign({ id, role }, process.env.JWT_SECRET, {
        expiresIn: '7d', // Token berlaku 7 hari
    });
};

// @desc    Register user baru (Pemilik / Penghuni)
// @route   POST /api/auth/register
const register = async (req, res) => {
    try {
        const { nama, name, namaKos, password, telepon, phone, role } = req.body;
        const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
        const displayName = String(nama || name || '').trim();
        const normalizedRole = role === 'tenant' ? 'penghuni' : role === 'owner' ? 'pemilik' : (role || 'pemilik');
        const normalizedPropertyName = String(namaKos || '').trim();

        if (!displayName) {
            return res.status(400).json({ success: false, message: 'Nama wajib diisi.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({ success: false, message: 'Format email tidak valid.' });
        }
        if (!password || String(password).length < 8) {
            return res.status(400).json({ success: false, message: 'Kata sandi minimal 8 karakter.' });
        }
        if (normalizedRole === 'penghuni') {
            return res.status(400).json({ success: false, message: 'Akun penghuni dibuat oleh pemilik kos. Minta pemilik membuatkan akun dari menu Penghuni.' });
        }
        if (normalizedRole !== 'pemilik') {
            return res.status(400).json({ success: false, message: 'Peran tidak valid.' });
        }
        if (normalizedRole === 'pemilik' && !normalizedPropertyName) {
            return res.status(400).json({ success: false, message: 'Nama kos wajib diisi.' });
        }

        // Cek apakah email sudah terdaftar
        const userExists = await User.findOne({ email: normalizedEmail });
        if (userExists) {
            return res.status(400).json({ success: false, message: 'Email sudah terdaftar!' });
        }

        // Hash password (F-02)
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        // Buat user baru
        const user = await User.create({
            nama: displayName,
            namaKos: normalizedPropertyName,
            email: normalizedEmail,
            password: hashedPassword,
            telepon: telepon || phone,
            role: normalizedRole
        });

        if (user) {
            res.status(201).json({
                success: true,
                message: 'Registrasi berhasil',
                data: {
                    token: generateToken(user._id, user.role),
                    user: publicUser(user)
                }
            });
        } else {
            res.status(400).json({ success: false, message: 'Data user tidak valid' });
        }
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Login user & get token
// @route   POST /api/auth/login
const login = async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const { password } = req.body;

        const roleInput = req.body.role;
        const requestedRole = roleInput === 'owner' ? 'pemilik' : roleInput === 'tenant' ? 'penghuni' : (roleInput || null);

        // Cari user berdasarkan email
        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Email dan kata sandi wajib diisi.' });
        }
        const user = await User.findOne({ email });
        if (!user || user.isActive === false) {
            return res.status(401).json({ success: false, message: 'Email atau password salah' });
        }

        // Cek kecocokan password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Email atau password salah' });
        }

        // Pastikan akun masuk melalui tab peran yang sesuai
        if (requestedRole && user.role !== requestedRole) {
            const message = requestedRole === 'pemilik'
                ? 'Akun ini bukan akun pemilik kos. Silakan masuk melalui tab Penghuni Kos.'
                : 'Akun ini bukan akun penghuni. Silakan masuk melalui tab Pemilik Kos.';
            return res.status(403).json({ success: false, message });
        }

        res.json({
            success: true,
            message: 'Login berhasil',
            data: {
                token: generateToken(user._id, user.role),
                user: publicUser(user)
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get user profile (Me)
// @route   GET /api/auth/me
const getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('-password');
        res.json({ success: true, data: publicUser(user) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const updateMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'Profil pengguna tidak ditemukan.' });
        }

        const nama = String(req.body.nama ?? req.body.name ?? user.nama).trim();
        const namaKos = String(req.body.namaKos ?? user.namaKos ?? '').trim();
        const email = String(req.body.email ?? user.email).trim().toLowerCase();
        const telepon = String(req.body.telepon ?? req.body.phone ?? user.telepon ?? '').trim();

        if (!nama) {
            return res.status(400).json({ success: false, message: 'Nama pemilik wajib diisi.' });
        }
        if (user.role === 'pemilik' && !namaKos) {
            return res.status(400).json({ success: false, message: 'Nama kos wajib diisi.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ success: false, message: 'Format email tidak valid.' });
        }

        const accountInput = req.body.rekeningPembayaran ?? user.rekeningPembayaran ?? [];
        if (!Array.isArray(accountInput) || accountInput.length > 10) {
            return res.status(400).json({ success: false, message: 'Maksimal 10 rekening pembayaran dapat disimpan.' });
        }
        const rekeningPembayaran = [];
        for (const account of accountInput) {
            const bankName = String(account?.bankName || '').trim();
            const accountNumber = String(account?.accountNumber || '').trim();
            const accountHolder = String(account?.accountHolder || '').trim();
            if (!bankName || !accountNumber || !accountHolder) {
                return res.status(400).json({ success: false, message: 'Nama bank, nomor rekening, dan nama pemilik rekening wajib diisi.' });
            }
            rekeningPembayaran.push({ bankName, accountNumber, accountHolder });
        }

        const qrisInput = req.body.qrisPembayaran === undefined
            ? user.qrisPembayaran
            : req.body.qrisPembayaran;
        let qrisPembayaran = null;
        if (qrisInput) {
            const imageData = String(qrisInput.imageData || '');
            if (
                imageData.length > 700000 ||
                !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(imageData)
            ) {
                return res.status(400).json({ success: false, message: 'QR harus berupa gambar PNG, JPG, atau WEBP maksimal 500 KB.' });
            }
            qrisPembayaran = {
                name: String(qrisInput.name || 'QR Pembayaran').trim().slice(0, 80),
                imageData
            };
        }

        const duplicateEmail = await User.findOne({
            email,
            _id: { $ne: user._id }
        });
        if (duplicateEmail) {
            return res.status(400).json({ success: false, message: 'Email sudah digunakan akun lain.' });
        }

        user.nama = nama;
        user.namaKos = namaKos;
        user.email = email;
        user.telepon = telepon;
        user.rekeningPembayaran = rekeningPembayaran;
        user.qrisPembayaran = qrisPembayaran;
        await user.save();

        res.json({
            success: true,
            message: 'Profil berhasil diperbarui.',
            data: publicUser(user)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = { register, login, getMe, updateMe };