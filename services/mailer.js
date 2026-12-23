const nodemailer = require('nodemailer');

const smtpConfigured = () =>
    Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

let transporter = null;
const getTransporter = () => {
    if (!transporter) {
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT || 587),
            secure: Number(process.env.SMTP_PORT || 587) === 465,
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        });
    }
    return transporter;
};

const sendOtpEmail = async (to, code) => {
    if (!smtpConfigured()) {
        const err = new Error('Layanan email belum dikonfigurasi di server (SMTP_HOST/SMTP_USER/SMTP_PASS).');
        err.code = 'SMTP_NOT_CONFIGURED';
        throw err;
    }
    await getTransporter().sendMail({
        from: process.env.SMTP_FROM || `CeKost <${process.env.SMTP_USER}>`,
        to,
        subject: 'Kode Verifikasi CeKost',
        text: `Kode verifikasi CeKost kamu: ${code}. Kode berlaku 10 menit. Jangan berikan kode ini ke siapa pun.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px">
            <h2 style="color:#2563EB;margin:0 0 12px">Verifikasi Email CeKost</h2>
            <p>Gunakan kode berikut untuk menyelesaikan pendaftaran akun pemilik kos:</p>
            <p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#111827">${code}</p>
            <p>Kode berlaku <b>10 menit</b>. Jangan berikan kode ini ke siapa pun, termasuk yang mengaku dari CeKost.</p>
        </div>`
    });
};

module.exports = { sendOtpEmail, smtpConfigured };
