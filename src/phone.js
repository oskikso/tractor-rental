export function formatPhone(raw) {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const number = digits.replace(/^[78]/, '').slice(0, 10);
  return ['+7', number.slice(0, 3), number.slice(3, 6),
    number.slice(6, 8), number.slice(8)].filter(Boolean).join('-');
}
