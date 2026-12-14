// Деньги и честные цифры. Правило: никаких чисел без источника.

// Форматирует число с пробелами между тысячами: 250000 → «250 000».
export function formatNumber(value) {
  const digits = String(Math.round(value));
  let result = '';
  let counter = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    result = digits[i] + result;
    counter += 1;
    if (counter % 3 === 0 && i > 0 && digits[i - 1] !== '-') result = ' ' + result;
  }
  return result;
}

// «180 000–260 000 ₸». null, если зарплата не указана.
export function formatSalary(min, max) {
  if (!min && !max) return null;
  if (min && max) return formatNumber(min) + '–' + formatNumber(max) + ' ₸';
  return formatNumber(min || max) + ' ₸';
}

// Есть ли у цифры источник и дата. Без них цифру не показываем.
export function hasSource(fact) {
  return Boolean(fact && fact.source && fact.date);
}

// Серая строка-контекст под зарплатой: только факты с источником.
// Возвращает { text, sources } или null.
export function buildContextLine(facts, lang) {
  const shown = (facts || []).filter(hasSource);
  if (shown.length === 0) return null;
  const texts = [];
  const sources = [];
  for (const fact of shown) {
    texts.push(fact['text_' + lang] || fact.text_ru);
    if (!sources.includes(fact.source)) sources.push(fact.source);
  }
  return { text: texts.join(' '), sources };
}

// Середина диапазона зарплаты, округлённая до тысячи. null, если данных нет.
export function salaryMiddle(min, max) {
  if (!min && !max) return null;
  if (min && max) return Math.round((min + max) / 2 / 1000) * 1000;
  return min || max;
}

// Считает одну колонку: зарплата минус аренда и транспорт.
// Каждая статья берётся только если у неё есть источник.
function column(salary, costs) {
  const missing = [];
  if (salary === null) return { salary: null, left: null, missing: ['salary'] };
  let left = salary;
  const rent = hasSource(costs.rent) ? costs.rent.value : null;
  const transport = hasSource(costs.transport) ? costs.transport.value : null;
  if (rent === null) missing.push('rent');
  else left -= rent;
  if (transport === null) missing.push('transport');
  else left -= transport;
  // Без аренды расчёт бессмысленный — честно говорим «нет данных».
  if (rent === null) return { salary, rent, transport, left: null, missing };
  return { salary, rent, transport, left, missing };
}

// «Честный расчёт: здесь и в Астане».
// stay — зарплата со слов местного сотрудника; leave — зарплата из конфига (если есть источник).
export function compareStayLeave(org, costs) {
  const staySalary = salaryMiddle(org.salary_min, org.salary_max);
  const astana = costs.leave.salary ? costs.leave.salary[org.interest] : null;
  const leaveSalary = hasSource(astana) ? salaryMiddle(astana.min, astana.max) : null;
  return {
    stay: column(staySalary, costs.stay),
    leave: column(leaveSalary, costs.leave)
  };
}

// Факты для выбранного города: без поля cities — для всех.
export function factsForCity(facts, city) {
  return (facts || []).filter((fact) => !fact.cities || fact.cities.includes(city));
}

// Расходы с поправкой на город: stayByCity[city] перекрывает stay.
export function costsForCity(costs, city) {
  const own = costs.stayByCity && costs.stayByCity[city];
  return own ? { ...costs, stay: { ...costs.stay, ...own } } : costs;
}
