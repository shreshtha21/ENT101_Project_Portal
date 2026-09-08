const nodemailer = require('nodemailer');

const devConsole = process.env.DEV_OTP_CONSOLE === '1';

let transporter = null;
if (!devConsole) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: false, // STARTTLS on 587
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

async function sendOtp(email, otp) {
  if (devConsole) {
    console.log(`[DEV_OTP_CONSOLE] OTP for ${email}: ${otp}`);
    return;
  }
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: email,
    subject: `Your ENT101 Portal code: ${otp}`,
    text: `Your one-time code for the ENT101 AUT'26 Startup Preference Portal is:\n\n${otp}\n\nIt expires in 10 minutes. If you did not request this, ignore this email.`,
    html: `<p>Your one-time code for the <b>ENT101 AUT'26 Startup Preference Portal</b> is:</p>
           <p style="font-size:28px;letter-spacing:6px;font-weight:700">${otp}</p>
           <p>It expires in 10 minutes. If you did not request this, ignore this email.</p>`,
  });
}

module.exports = { sendOtp };
