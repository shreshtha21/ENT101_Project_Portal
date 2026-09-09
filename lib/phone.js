// Coordinator contact numbers. Indian 10-digit mobile numbers, optionally written
// with a +91 / 0 prefix and any mix of spaces, dashes or brackets.
function normalizePhone(raw) {
  let digits = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return digits;
}

const PHONE_HELP = 'Enter a valid 10-digit Indian mobile number (it may start with +91).';

module.exports = { normalizePhone, PHONE_HELP };
