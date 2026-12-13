// Хранилище на телефоне (localStorage) в одном месте.
// Если пользователь вошёл в аккаунт, изменения важных ключей отправляются в аккаунт (см. account-ui.js).

const listeners = [];

export function getItem(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

export function setItem(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* нет места — не критично */ }
  for (const listener of listeners) listener(key);
}

export function removeItem(key) {
  try { localStorage.removeItem(key); } catch (error) { /* ничего */ }
}

// Подписка на изменения (нужна для синхронизации с аккаунтом).
export function onChange(listener) {
  listeners.push(listener);
}
