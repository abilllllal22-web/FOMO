import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber, formatSalary, buildContextLine, compareStayLeave } from '../js/logic/money.js';
import { buildPassport, wrapText } from '../js/logic/passport.js';
import { contrastRatio } from '../js/logic/contrast.js';

const NBSP = ' ';

test('формат зарплаты', () => {
  assert.equal(formatNumber(250000), '250' + NBSP + '000');
  assert.equal(formatNumber(1500), '1' + NBSP + '500');
  assert.equal(formatNumber(999), '999');
  assert.equal(formatSalary(180000, 260000), '180' + NBSP + '000–260' + NBSP + '000' + NBSP + '₸');
  assert.equal(formatSalary(null, null), null);
});

test('строка-контекст: без источника цифра не показывается', () => {
  const facts = [
    { text_ru: 'Факт 1.', source: 'Zakon.kz', date: 'Q3 2025' },
    { text_ru: 'Факт без источника.', source: '', date: '2026' }
  ];
  const line = buildContextLine(facts, 'ru');
  assert.equal(line.text, 'Факт 1.');
  assert.deepEqual(line.sources, ['Zakon.kz']);
  assert.equal(buildContextLine([facts[1]], 'ru'), null);
});

test('здесь и в Астане: нет данных — честно null', () => {
  const org = { interest: 'medicine', salary_min: 200000, salary_max: 300000 };
  const costs = {
    stay: { rent: { value: 150000, source: 'S', date: 'D' }, transport: { value: 0, source: '', date: '' } },
    leave: { rent: { value: 230000, source: 'S', date: 'D' }, transport: {}, salary: {} }
  };
  const result = compareStayLeave(org, costs);
  assert.equal(result.stay.left, 100000);
  assert.deepEqual(result.stay.missing, ['transport']);
  assert.equal(result.leave.salary, null);
  assert.equal(result.leave.left, null);
});

test('паспорт проб и перенос строк', () => {
  const passport = buildPassport('Көк-Түлкі-42', [
    { org_id: 'a', status: 'feedback_ready', created_at: '2026-12-10T10:00:00Z', advice_quote: 'Совет' },
    { org_id: 'b', status: 'sent', created_at: '2026-12-12T10:00:00Z' }
  ], (item) => 'Орг ' + item.org_id);
  assert.equal(passport.rows[0].stepsDone, 3);
  assert.equal(passport.rows[1].stepsDone, 2);
  assert.equal(passport.quote, 'Совет');
  assert.deepEqual(wrapText('один два три четыре', 9), ['один два', 'три', 'четыре']);
});

test('контраст палитры — не ниже WCAG AA 4.5:1', () => {
  const sand = '#F6F1E7';
  assert.ok(contrastRatio('#1F2328', sand) >= 4.5);
  assert.ok(contrastRatio('#A34A22', sand) >= 4.5);   // медь для текста
  assert.ok(contrastRatio('#FFFFFF', '#B5562C') >= 4.5); // белый текст на медной кнопке
  assert.ok(contrastRatio('#4E6854', sand) >= 4.5);   // шалфей для текста
  assert.ok(contrastRatio('#2F5D7C', sand) >= 4.5);   // ссылки
  assert.ok(contrastRatio('#5A5F66', sand) >= 4.5);   // серый
});

test('факты и аренда по городу', async () => {
  const { factsForCity, costsForCity } = await import('../js/logic/money.js');
  const facts = [{ id: 'a', cities: ['aktobe'] }, { id: 'u', cities: ['jezkazgan'] }, { id: 'all' }];
  assert.deepEqual(factsForCity(facts, 'aktobe').map((f) => f.id), ['a', 'all']);
  const costs = { stay: { rent: { value: 150000 }, transport: { value: 0 } }, stayByCity: { aktobe: { rent: { value: 135000 } } }, leave: {} };
  assert.equal(costsForCity(costs, 'aktobe').stay.rent.value, 135000);
  assert.equal(costsForCity(costs, 'aktobe').stay.transport.value, 0);
  assert.equal(costsForCity(costs, 'satpayev').stay.rent.value, 150000);
});
