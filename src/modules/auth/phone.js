function normalizePhone(value) {
  if (typeof value !== 'string' || !/^\+?[\d ()-]+$/.test(value)) return null;
  let digits = value.replace(/\D/g, '');
  if (digits.length === 9) digits = `998${digits}`;
  return /^998\d{9}$/.test(digits) ? `+${digits}` : null;
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 5 && Buffer.byteLength(value, 'utf8') <= 72;
}

module.exports = { normalizePhone, validPassword };
