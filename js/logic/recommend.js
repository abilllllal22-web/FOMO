// Умный подбор «почему тебе это».
// У каждой организации 3 тега-оси: с кем (people/tech/info), как (hands/head), где (inside/outside).
// Профиль школьника — веса этих тегов. «Полезно» добавляет +1 тегам организации,
// «Не моё» — -1. Профиль хранится только в localStorage и на сервер не уходит.

export const AXES = {
  with: ['people', 'tech', 'info'],
  how: ['hands', 'head'],
  where: ['inside', 'outside']
};

// Пустой профиль: все веса ноль, оценок нет.
export function emptyProfile() {
  return {
    weights: { people: 0, tech: 0, info: 0, hands: 0, head: 0, inside: 0, outside: 0 },
    rated: {}
  };
}

// Три тега организации списком.
export function orgTags(org) {
  return [org.tag_with, org.tag_how, org.tag_where];
}

// Возвращает НОВЫЙ профиль после оценки (старый не меняем).
// Если организацию уже оценивали, сначала отменяем прошлую оценку.
export function updateProfile(profile, org, rating) {
  const weights = { ...profile.weights };
  const rated = { ...profile.rated };
  const previous = rated[org.id] || 0;
  for (const tag of orgTags(org)) {
    weights[tag] = (weights[tag] || 0) - previous + rating;
  }
  rated[org.id] = rating;
  return { weights, rated };
}

// Сумма весов тегов организации + небольшой бонус, если совпадает выбранный интерес.
export function scoreOrg(profile, org, interest) {
  let score = 0;
  for (const tag of orgTags(org)) {
    score += profile.weights[tag] || 0;
  }
  if (interest && org.interest === interest) score += 0.5;
  return score;
}

// Объяснение «почему тебе это». Возвращает { type, tag }:
//  liked    — у организации есть тег, который школьнику понравился;
//  opposite — школьник сказал «не моё» про тег на этой же оси, а здесь другой вариант;
//  interest — совпадает с выбранным интересом;
//  new      — просто что-то новое.
export function explain(profile, org, interest) {
  let bestTag = null;
  let bestWeight = 0;
  for (const tag of orgTags(org)) {
    const weight = profile.weights[tag] || 0;
    if (weight > bestWeight) { bestWeight = weight; bestTag = tag; }
  }
  if (bestTag) return { type: 'liked', tag: bestTag };

  // Ищем ось, где школьнику что-то не понравилось, а у этой организации — другое.
  let worstTag = null;
  let worstWeight = 0;
  for (const axis of Object.keys(AXES)) {
    const orgValue = org['tag_' + axis];
    for (const tag of AXES[axis]) {
      const weight = profile.weights[tag] || 0;
      if (tag !== orgValue && weight < worstWeight) { worstWeight = weight; worstTag = tag; }
    }
  }
  if (worstTag) return { type: 'opposite', tag: worstTag };
  if (interest && org.interest === interest) return { type: 'interest', tag: null };
  return { type: 'new', tag: null };
}

// Главная функция подбора: сортирует организации по сумме весов.
// Уже оценённые организации не предлагаем снова. limit — сколько вернуть.
export function recommend(profile, orgs, interest, limit = 3) {
  const items = [];
  orgs.forEach((org, index) => {
    if (profile.rated[org.id] !== undefined) return;
    items.push({ org, index, score: scoreOrg(profile, org, interest), reason: explain(profile, org, interest) });
  });
  // По убыванию очков; при равенстве — в исходном порядке.
  items.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return items.slice(0, limit);
}

// Есть ли у профиля хоть одна оценка (иначе рекомендации не показываем).
export function hasRatings(profile) {
  return Object.keys(profile.rated).length > 0;
}
