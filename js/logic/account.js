// Слияние данных телефона и аккаунта при входе.
// Правило простое: настройки берём из аккаунта (если есть), списки объединяем,
// а если на телефоне был свой токен с ответами — переносим ответы на токен аккаунта.

export const SETTING_FIELDS = ['nick', 'age_group', 'lang', 'city', 'theme', 'interest'];

// Объединение двух списков без повторов.
export function union(listA, listB) {
  const result = [];
  for (const item of (listA || []).concat(listB || [])) {
    if (!result.includes(item)) result.push(item);
  }
  return result;
}

function hasRatings(profile) {
  return Boolean(profile && profile.rated && Object.keys(profile.rated).length > 0);
}

// local и remote — объекты { nick, age_group, lang, city, theme, interest, profile, favorites, listened, token }.
// Возвращает итоговое состояние и mergeFrom — токен телефона, ответы с которого надо перенести (или null).
export function mergeState(local, remote) {
  if (!remote) return { ...local, mergeFrom: null };
  const result = {};
  for (const field of SETTING_FIELDS) result[field] = remote[field] || local[field] || null;
  result.favorites = union(remote.favorites, local.favorites);
  result.listened = union(remote.listened, local.listened);
  result.profile = hasRatings(remote.profile) ? remote.profile : (local.profile || null);
  result.token = remote.token || local.token || null;
  result.mergeFrom = remote.token && local.token && remote.token !== local.token ? local.token : null;
  return result;
}
