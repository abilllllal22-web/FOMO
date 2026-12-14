// Поиск проб профессий: текст + фильтры (город, сфера, тип задачи, тег, есть ли голос).
// Работает на телефоне по уже загруженному списку — без лишних запросов к серверу.

// Приводит текст к виду для сравнения: маленькие буквы, «ё» → «е», без лишних пробелов.
export function normalize(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

// Поля организации и их вес: совпадение в названии важнее, чем в тексте задачи.
const FIELDS = [
  ['name', 3],
  ['worker', 2],
  ['path', 1],
  ['task', 1]
];

// Проходит ли организация фильтры.
function matchesFilters(org, filters) {
  if (filters.city && org.city !== filters.city) return false;
  if (filters.interest && org.interest !== filters.interest) return false;
  if (filters.taskType && org.task_type !== filters.taskType) return false;
  if (filters.withVoice && !(org.voice_intro_path && org.voice_consent)) return false;
  if (filters.tag && ![org.tag_with, org.tag_how, org.tag_where].includes(filters.tag)) return false;
  return true;
}

// Очки совпадения текста. Каждое слово запроса должно найтись хотя бы в одном поле,
// иначе возвращаем -1 (не подходит). sphereLabel — название сферы на языке пользователя.
export function scoreText(org, words, sphereLabel) {
  let total = 0;
  for (const word of words) {
    let best = 0;
    for (const [field, weight] of FIELDS) {
      const text = normalize((org[field + '_ru'] || '') + ' ' + (org[field + '_kk'] || ''));
      if (text.includes(word) && weight > best) best = weight;
    }
    if (normalize(sphereLabel).includes(word) && best < 2) best = 2;
    if (best === 0) return -1;
    total += best;
  }
  return total;
}

// Главная функция. Возвращает подходящие организации, самые релевантные — первыми.
export function searchOrgs(orgs, filters, sphereLabelOf) {
  const words = normalize(filters.query).split(' ').filter(Boolean);
  const found = [];
  orgs.forEach((org, index) => {
    if (!matchesFilters(org, filters)) return;
    const score = words.length ? scoreText(org, words, sphereLabelOf ? sphereLabelOf(org) : '') : 0;
    if (score < 0) return;
    found.push({ org, score, index });
  });
  found.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return found.map((item) => item.org);
}

// Новая проба — добавлена за последние 14 дней. Её помечаем значком «Новое» и показываем первой.
export function isNewOrg(org, now = Date.now(), days = 14) {
  return Boolean(org.created_at) && now - new Date(org.created_at).getTime() < days * 86400000;
}

// Сортировка: new — сначала новые, old — сначала старые, short — короткие задания, voice — с голосом сотрудника.
export function sortOrgs(list, mode) {
  const time = (org) => new Date(org.created_at || 0).getTime();
  const sorted = list.slice();
  if (mode === 'old') sorted.sort((a, b) => time(a) - time(b));
  else if (mode === 'short') sorted.sort((a, b) => (a.duration_min - b.duration_min) || (time(b) - time(a)));
  else if (mode === 'voice') sorted.sort((a, b) => (Number(Boolean(b.voice_intro_path)) - Number(Boolean(a.voice_intro_path))) || (time(b) - time(a)));
  else sorted.sort((a, b) => time(b) - time(a));
  return sorted;
}
