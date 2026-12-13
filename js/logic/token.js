// Секретный токен школьника и код восстановления.
// Токен = 128 бит случайности = 32 шестнадцатеричных символа.
// Он лежит в localStorage; на сервер в базу попадает только его sha256-хэш.

const HEX = '0123456789abcdef';

// Создаёт новый токен из 16 случайных байт.
export function generateToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let token = '';
  for (const byte of bytes) {
    token += HEX[Math.floor(byte / 16)] + HEX[byte % 16];
  }
  return token;
}

// Проверяет, что строка — правильный токен.
export function isValidToken(token) {
  return typeof token === 'string' && /^[0-9a-f]{32}$/.test(token);
}

// Показывает токен удобно: 8 групп по 4 символа, большими буквами.
export function formatRecoveryCode(token) {
  const groups = [];
  for (let i = 0; i < token.length; i += 4) {
    groups.push(token.slice(i, i + 4).toUpperCase());
  }
  return groups.join('-');
}

// Превращает введённый код обратно в токен (убирает дефисы и пробелы).
// Возвращает null, если код неправильный.
export function parseRecoveryCode(input) {
  const cleaned = String(input || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return isValidToken(cleaned) ? cleaned : null;
}
