// Лестница из 4 ступеней: Услышать → Попробовать → Получить отзыв → Прийти.
// Здесь только логика: какие ступени пройдены и какая следующая.

export const STEPS = ['listen', 'try', 'feedback', 'visit'];

// Порядок статусов ответа: чем больше число, тем дальше продвинулся ответ.
const STATUS_RANK = { sent: 1, forwarded: 2, feedback_ready: 3 };

// Из всех ответов школьника выбирает самый продвинутый по этой организации.
export function pickSubmission(submissions, orgId) {
  let best = null;
  for (const item of submissions || []) {
    if (item.org_id !== orgId) continue;
    const rank = (STATUS_RANK[item.status] || 0) + (item.visited ? 1 : 0);
    const bestRank = best ? (STATUS_RANK[best.status] || 0) + (best.visited ? 1 : 0) : -1;
    if (rank > bestRank) best = item;
  }
  return best;
}

// Считает состояние лестницы.
// hasVoice — есть ли у организации «Голос профессии»; listened — слушал ли его школьник.
// Возвращает { done: {listen, try, feedback, visit}, next, waiting }.
export function getLadderState({ hasVoice, listened, submission }) {
  const done = {
    listen: Boolean(listened || !hasVoice || submission),
    try: Boolean(submission),
    feedback: Boolean(submission && submission.status === 'feedback_ready'),
    visit: Boolean(submission && submission.status === 'feedback_ready' && submission.visited)
  };
  let next = null;
  for (const step of STEPS) {
    if (!done[step]) { next = step; break; }
  }
  // Ответ сдан, но отзыв ещё не готов — школьнику остаётся только ждать.
  const waiting = next === 'feedback';
  return { done, next, waiting };
}

// Можно ли записаться на визит: только после отзыва.
export function canVisit(state) {
  return state.done.feedback;
}
