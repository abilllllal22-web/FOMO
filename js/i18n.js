// Переводы интерфейса. Все тексты лежат в /i18n/kk.json и /i18n/ru.json.
// t('ключ') возвращает текст на текущем языке. Если в казахском нет ключа — берём русский.

let current = 'ru';
let dict = {};
let fallback = {};

// Загружает словарь языка (и русский как запасной).
export async function loadLang(lang) {
  current = lang === 'kk' ? 'kk' : 'ru';
  fallback = await fetchJson('/i18n/ru.json');
  dict = current === 'ru' ? fallback : await fetchJson('/i18n/' + current + '.json');
  document.documentElement.lang = current;
  applyStatic(document);
}

// Скачивает JSON; при ошибке возвращает пустой объект, чтобы сайт не падал.
async function fetchJson(url) {
  try {
    const response = await fetch(url);
    return response.ok ? await response.json() : {};
  } catch (error) {
    return {};
  }
}

export function getLang() {
  return current;
}

// Текст по ключу. vars подставляются вместо {имя}: t('hello', { name: 'Ая' }).
export function t(key, vars) {
  let text = dict[key] !== undefined ? dict[key] : fallback[key];
  if (text === undefined) return key;
  if (vars) {
    for (const name of Object.keys(vars)) {
      text = text.split('{' + name + '}').join(String(vars[name]));
    }
  }
  return text;
}

// Берёт поле из базы на текущем языке: pick(org, 'name') → org.name_kk или org.name_ru.
// Возвращает { text, isFallback }: isFallback = true, если казахского нет и показан русский.
export function pick(row, field) {
  const own = row[field + '_' + current];
  if (own) return { text: own, isFallback: false };
  return { text: row[field + '_ru'] || '', isFallback: current !== 'ru' };
}

// Подставляет тексты в статичную разметку: data-i18n="ключ" и data-i18n-aria="ключ".
export function applyStatic(root) {
  root.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((node) => {
    node.setAttribute('aria-label', t(node.dataset.i18nAria));
  });
}
