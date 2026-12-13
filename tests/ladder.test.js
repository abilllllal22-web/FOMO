import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLadderState, canVisit, pickSubmission } from '../js/logic/ladder.js';

test('новичок: следующая ступень — услышать', () => {
  const state = getLadderState({ hasVoice: true, listened: false, submission: null });
  assert.equal(state.next, 'listen');
  assert.equal(canVisit(state), false);
});

test('если голоса нет, сразу «попробовать»', () => {
  assert.equal(getLadderState({ hasVoice: false, listened: false, submission: null }).next, 'try');
});

test('ответ сдан — ждём отзыв, прийти нельзя', () => {
  const state = getLadderState({ hasVoice: true, listened: true, submission: { status: 'sent' } });
  assert.equal(state.next, 'feedback');
  assert.equal(state.waiting, true);
  assert.equal(canVisit(state), false);
});

test('отзыв готов — открывается «прийти»', () => {
  const state = getLadderState({ hasVoice: true, listened: true, submission: { status: 'feedback_ready', visited: false } });
  assert.equal(state.next, 'visit');
  assert.equal(canVisit(state), true);
});

test('все ступени пройдены', () => {
  const state = getLadderState({ hasVoice: true, listened: true, submission: { status: 'feedback_ready', visited: true } });
  assert.equal(state.next, null);
});

test('выбирается самый продвинутый ответ по организации', () => {
  const list = [
    { id: 1, org_id: 'a', status: 'sent' },
    { id: 2, org_id: 'a', status: 'feedback_ready' },
    { id: 3, org_id: 'b', status: 'feedback_ready', visited: true }
  ];
  assert.equal(pickSubmission(list, 'a').id, 2);
  assert.equal(pickSubmission(list, 'c'), null);
});
