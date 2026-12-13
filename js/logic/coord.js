// Помощь координатору: просроченные ответы, «Собери группу», ссылка на WhatsApp.

export const OVERDUE_HOURS = 48;

// Ждёт ли ответ отзыва дольше 48 часов.
export function isOverdue(submission, now = new Date()) {
  if (submission.status === 'feedback_ready') return false;
  const hours = (now - new Date(submission.created_at)) / 3600000;
  return hours > OVERDUE_HOURS;
}

// Порядок для координатора: сначала просроченные (самые старые сверху),
// потом остальные — новые сверху.
export function sortForCoordinator(submissions, now = new Date()) {
  const overdue = submissions.filter((s) => isOverdue(s, now));
  const rest = submissions.filter((s) => !isOverdue(s, now));
  overdue.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  rest.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return overdue.concat(rest);
}

// «Собери группу»: организации, где 3+ школьника получили отзыв, но ещё не были на визите.
// Возвращает [{ orgId, nicks: [...] }].
export function findGroupVisits(submissions, minSize = 3) {
  const byOrg = {};
  for (const item of submissions) {
    if (item.status !== 'feedback_ready' || item.visited) continue;
    if (!byOrg[item.org_id]) byOrg[item.org_id] = [];
    if (!byOrg[item.org_id].includes(item.nick)) byOrg[item.org_id].push(item.nick);
  }
  const groups = [];
  for (const orgId of Object.keys(byOrg)) {
    if (byOrg[orgId].length >= minSize) groups.push({ orgId, nicks: byOrg[orgId] });
  }
  return groups;
}

// Приводит номер к виду для wa.me: только цифры, «8 7…» → «7 7…».
// Возвращает null, если номер не похож на казахстанский мобильный.
export function normalizePhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '8') digits = '7' + digits.slice(1);
  if (digits.length === 10 && digits[0] === '7') digits = '7' + digits;
  return /^77\d{9}$/.test(digits) ? digits : null;
}

// Текст для сотрудника: задача, вопрос школьника, ответ и подсказка из 3 пунктов.
// labels — подписи на нужном языке (из i18n).
export function buildForwardMessage({ nick, task, question, answer }, labels) {
  const parts = [labels.greeting, '', labels.task + ': ' + task];
  if (question) parts.push('', labels.question + ': ' + question);
  parts.push('', labels.answer + ' (' + nick + '):', answer, '', labels.tips);
  return parts.join('\n');
}

// Ссылка «Переслать сотруднику». null, если номера нет.
export function buildWhatsAppLink(phone, text) {
  const digits = normalizePhone(phone);
  if (!digits) return null;
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text);
}
