// Логика профиля и сообществ без интерфейса — чтобы проверять тестами (tests/social.test.js).

// Ник: 3–24 символа, буквы (в том числе казахские), цифры, «_», «.», «-». Такое же правило стоит в базе.
export const NICK_RE = /^[A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9_.-]{3,24}$/;

export function nickError(nick) {
  const value = (nick || '').trim();
  if (value.length < 3) return 'short';
  if (value.length > 24) return 'long';
  if (!NICK_RE.test(value)) return 'chars';
  if (/\d{10,}/.test(value)) return 'chars';
  return null;
}

// Ссылка в сообщении: только https. «example.com» превращаем в «https://example.com».
// Возвращает { url } или { error } ('invalid' / 'contacts'); пустая строка — { url: null }.
export function normalizeLink(input) {
  let value = (input || '').trim();
  if (!value) return { url: null };
  if (/^http:\/\//i.test(value)) value = 'https://' + value.slice(7);
  if (!/^https:\/\//i.test(value)) value = 'https://' + value;
  let parsed;
  try { parsed = new URL(value); } catch (error) { return { error: 'invalid' }; }
  if (!parsed.hostname.includes('.') || /[\s<>"]/.test(value) || value.length > 500) return { error: 'invalid' };
  if (hasContacts(value)) return { error: 'contacts' };
  return { url: parsed.href };
}

// Копия серверной проверки has_contacts: почта, телефон, мессенджеры.
// В сообществах нет личных сообщений — всё общение открыто, контакты не публикуем.
export function hasContacts(text) {
  if (!text) return false;
  const compact = text.replace(/[\s().+-]/g, '');
  return /[^\s@/]+@[^\s@]+\.[a-zа-я]{2,}/i.test(text)
    || /\d{10,}/.test(compact)
    || /(t\.me\/|telegram\.(me|org)\/|wa\.me|whatsapp\.com|instagram\.com|instagr\.am|snapchat\.com|vk\.com\/(im|write))/i.test(text);
}

// Сводка портфолио: сколько проб, отзывов, визитов и разных сфер.
export function portfolioStats(items) {
  const list = items || [];
  return {
    trials: list.length,
    feedback: list.filter((item) => item.step === 'feedback' || item.step === 'visit').length,
    visits: list.filter((item) => item.step === 'visit').length,
    spheres: new Set(list.map((item) => item.interest)).size
  };
}

// Достижения. earned — получено ли; считаются из портфолио и активности в сообществах.
export function computeBadges(items, posts, mentor) {
  const stats = portfolioStats(items);
  return [
    { id: 'first_try', earned: stats.trials >= 1 },
    { id: 'feedback', earned: stats.feedback >= 1 },
    { id: 'explorer', earned: stats.spheres >= 3 },
    { id: 'visit', earned: stats.visits >= 1 },
    { id: 'helper', earned: (posts || 0) >= 10 },
    { id: 'mentor', earned: Boolean(mentor) }
  ];
}

// «5 мин назад» → { key: 'min', n: 5 }. Ключ переводится через i18n (time.min и т. д.).
export function timeAgo(value, now) {
  const seconds = Math.max(0, Math.round(((now || Date.now()) - new Date(value).getTime()) / 1000));
  if (seconds < 60) return { key: 'now', n: 0 };
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return { key: 'min', n: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: 'hour', n: hours };
  const days = Math.floor(hours / 24);
  if (days < 30) return { key: 'day', n: days };
  return { key: 'date', n: 0 };
}

// Первая буква ника для аватара-монограммы.
export function initialOf(nick) {
  const letter = (nick || '?').trim().replace(/^[^A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9]+/, '')[0] || '?';
  return letter.toUpperCase();
}
