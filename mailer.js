const devConsole = process.env.DEV_OTP_CONSOLE === '1';

async function sendOtp(email, otp) {
  if (devConsole) {
    console.log(`[DEV_OTP_CONSOLE] OTP for ${email}: ${otp}`);
    return;
  }

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    throw new Error('BREVO_API_KEY environment variable is not set');
  }

  const senderEmail = process.env.BREVO_SENDER_EMAIL || process.env.SENDER_EMAIL || 'ent101.portal@gmail.com';
  const senderName = process.env.BREVO_SENDER_NAME || 'ENT101 Portal';

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'accept': 'application/json',
      'api-key': apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email }],
      subject: `Your ENT101 Portal code: ${otp}`,
      textContent: `Your one-time code for the ENT101 AUT'26 Startup Preference Portal is:\n\n${otp}\n\nIt expires in 10 minutes. If you did not request this, ignore this email.`,
      htmlContent: `<p>Your one-time code for the <b>ENT101 AUT'26 Startup Preference Portal</b> is:</p>
           <p style="font-size:28px;letter-spacing:6px;font-weight:700">${otp}</p>
           <p>It expires in 10 minutes. If you did not request this, ignore this email.</p>`,
    }),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Brevo API error (${res.status}): ${errorText}`);
  }
}

module.exports = { sendOtp };
