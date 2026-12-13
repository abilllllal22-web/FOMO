// Подсчёт воронки и «Что изменилось?» для координатора.
// Данные: счётчики событий (event_counts) и список ответов (submissions).

export const REFLECTIONS = ['more', 'not_mine', 'study_here', 'leave_maybe_return', 'unsure'];

// Округление до одного знака после запятой.
function round1(value) {
  return Math.round(value * 10) / 10;
}

// Оставляет ответы, созданные не раньше даты since (null = все).
export function filterSince(submissions, since) {
  if (!since) return submissions;
  return submissions.filter((item) => new Date(item.created_at) >= since);
}

// Воронка. counts — объект { opened: 120, listened_voice: 40, ... }.
// Возвращает шаги по порядку и главную метрику «контакт на 100 открывших».
export function computeFunnel(counts, submissions) {
  const contacts = submissions.filter((s) => s.status === 'feedback_ready').length;
  const steps = [
    { key: 'opened', value: counts.opened || 0 },
    { key: 'listened_voice', value: counts.listened_voice || 0 },
    { key: 'took_task', value: counts.took_task || 0 },
    { key: 'submitted', value: counts.submitted || 0 },
    { key: 'contact', value: contacts },
    { key: 'useful', value: submissions.filter((s) => s.rating === 1).length },
    { key: 'visited', value: submissions.filter((s) => s.visited).length }
  ];
  const opened = steps[0].value;
  for (const step of steps) {
    step.percent = opened > 0 ? round1((step.value / opened) * 100) : 0;
  }
  const contactsPer100 = opened > 0 ? round1((contacts / opened) * 100) : 0;
  return { steps, contactsPer100 };
}

// Сколько раз выбрали каждый вариант «Что изменилось?» (+ сколько пропустили).
export function countReflections(submissions) {
  const result = { more: 0, not_mine: 0, study_here: 0, leave_maybe_return: 0, unsure: 0, skipped: 0 };
  for (const item of submissions) {
    if (item.status !== 'feedback_ready') continue;
    if (item.reflection && result[item.reflection] !== undefined) result[item.reflection] += 1;
    else result.skipped += 1;
  }
  return result;
}

// Среднее время от сдачи ответа до отзыва, в часах. null, если отзывов ещё нет.
export function averageFeedbackHours(submissions) {
  let total = 0;
  let count = 0;
  for (const item of submissions) {
    if (!item.feedback_at) continue;
    const hours = (new Date(item.feedback_at) - new Date(item.created_at)) / 3600000;
    total += hours;
    count += 1;
  }
  return count > 0 ? round1(total / count) : null;
}

// CSV для README. Без ников и любых идентификаторов — только цифры.
export function toCsv(funnel, reflections, avgHours, periodLabel) {
  const lines = ['metric,value,percent_of_opened'];
  for (const step of funnel.steps) {
    lines.push(step.key + ',' + step.value + ',' + step.percent);
  }
  lines.push('contacts_per_100_opened,' + funnel.contactsPer100 + ',');
  for (const key of Object.keys(reflections)) {
    lines.push('reflection_' + key + ',' + reflections[key] + ',');
  }
  lines.push('avg_hours_to_feedback,' + (avgHours === null ? '' : avgHours) + ',');
  lines.push('period,' + periodLabel + ',');
  return lines.join('\n') + '\n';
}
