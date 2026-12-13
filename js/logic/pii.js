// Фильтр личных данных. Прежде чем отправить ответ, ищем в тексте то,
// что может выдать школьника: телефон, email, ИИН, ссылку на соцсеть.
// Похожая проверка есть и в базе (has_personal_data), на случай обхода сайта.

const EMAIL = /[^\s@]+@[^\s@]+\.[a-zа-я]{2,}/i;
const SOCIAL = /(instagram\.com|instagr\.am|t\.me\/|telegram\.me|vk\.com|tiktok\.com|facebook\.com|fb\.com|wa\.me|whatsapp\.com|youtube\.com|threads\.net|snapchat\.com)/i;
const HANDLE = /(^|\s)@[a-z0-9_.]{3,}/i; // «@aigerim_15» — ник в соцсети

// Убирает пробелы, скобки, дефисы и точки, чтобы «+7 (701) 123-45-67» стало «+77011234567».
function compactDigits(text) {
  return text.replace(/[\s().-]/g, '');
}

// Возвращает список найденных видов личных данных: ['phone', 'email', 'iin', 'social'].
// Пустой список — всё в порядке, можно отправлять.
export function findPersonalData(text) {
  const found = [];
  if (!text) return found;
  const compact = compactDigits(text);

  if (EMAIL.test(text)) found.push('email');

  // Телефон Казахстана: +7 7xx…, 8 7xx…, 7 7xx… (11 цифр).
  const phone = /(\+?7|8)7\d{9}(?!\d)/.test(compact);
  // ИИН: ровно 12 цифр подряд.
  const iin = /(^|\D)\d{12}(?!\d)/.test(compact);
  // Любые 10 и больше цифр подряд — похоже на номер.
  const longNumber = /\d{10,}/.test(compact);

  if (phone) found.push('phone');
  if (iin && !phone) found.push('iin');
  if (longNumber && !phone && !iin) found.push('phone');

  if (SOCIAL.test(text) || HANDLE.test(text)) found.push('social');
  return found;
}
