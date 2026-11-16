// The coach's rule: what goes in the weight box next time, and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestion, earnedIncrease, lastEntriesFor } from '../js/progression.js';
import { set } from './helpers.mjs';

const press = { name: 'Incline press', targetSets: 3, repRange: '8-12', increment: 2.5 };
const entry = (date, sets) => ({ date, day: 'Push', name: press.name, note: '', sets: sets.map(([w, r]) => set(w, r)) });

test('no history: verdict none and no weight suggested', () => {
  const s = suggestion(null, press);
  assert.equal(s.verdict, 'none');
  assert.equal(s.weight, null);
});

test('up: heaviest set reached the top of the range, so add the increment', () => {
  const s = suggestion(entry('2026-11-02', [[40, 12], [40, 10], [40, 9]]), press);
  assert.equal(s.verdict, 'up');
  assert.equal(s.weight, 42.5);
  assert.equal(s.lastText, '40kg × 12, 10, 9');
});

test('up uses the default 2.5kg when the exercise has no increment', () => {
  const s = suggestion(entry('2026-11-02', [[40, 12], [40, 10], [40, 9]]), { ...press, increment: undefined });
  assert.equal(s.weight, 42.5);
});

test('hold: a set fell below the range, so repeat the weight', () => {
  const s = suggestion(entry('2026-11-02', [[40, 10], [40, 8], [40, 6]]), press);
  assert.equal(s.verdict, 'hold');
  assert.equal(s.weight, 40);
});

test('building: same weight, more total reps than the session before', () => {
  const prior = entry('2026-10-26', [[40, 9], [40, 8], [40, 8]]);
  const last = entry('2026-11-02', [[40, 10], [40, 9], [40, 8]]);
  const s = suggestion(last, press, prior);
  assert.equal(s.verdict, 'building');
  assert.equal(s.weight, 40);
  assert.equal(s.repsDelta, 2);
});

test('fading: same weight, fewer total reps — and it outranks "up"', () => {
  // The last session on its own passes the gate (12 on the top set), but the
  // total fell 33 -> 31. Adding load on top of falling volume is the mistake
  // this verdict exists to prevent.
  const prior = entry('2026-10-26', [[40, 12], [40, 11], [40, 10]]);
  const last = entry('2026-11-02', [[40, 12], [40, 10], [40, 9]]);
  const s = suggestion(last, press, prior);
  assert.equal(s.verdict, 'fading');
  assert.equal(s.weight, 40);
  assert.equal(s.repsDelta, -2);
});

test('rep counts at different weights are not compared', () => {
  const prior = entry('2026-10-26', [[37.5, 12], [37.5, 12], [37.5, 12]]);
  const last = entry('2026-11-02', [[40, 9], [40, 8], [40, 8]]);
  const s = suggestion(last, press, prior);
  assert.equal(s.repsDelta, null);
  assert.equal(s.verdict, 'hold');
});

test('the suggestion anchors on the heaviest set, not a lighter drop-off set', () => {
  const s = suggestion(entry('2026-11-02', [[40, 9], [40, 8], [35, 8]]), press);
  assert.equal(s.weight, 40);
});

test('earnedIncrease: top set at the top of the range, the rest at least at the bottom', () => {
  assert.equal(earnedIncrease([set(40, 12), set(40, 9), set(40, 8)], '8-12', 3), true);
  // Beating the top of the range must not be punished.
  assert.equal(earnedIncrease([set(40, 14), set(40, 10), set(40, 8)], '8-12', 3), true);
});

test('earnedIncrease: false when the top set is short, a set misses the bottom, or a set is missing', () => {
  assert.equal(earnedIncrease([set(40, 11), set(40, 10), set(40, 9)], '8-12', 3), false);
  assert.equal(earnedIncrease([set(40, 12), set(40, 10), set(40, 7)], '8-12', 3), false);
  assert.equal(earnedIncrease([set(40, 12), set(40, 12)], '8-12', 3), false);
  assert.equal(earnedIncrease([set(40, 12)], 'nonsense', 1), false);
});

test('lastEntriesFor finds history by id after a rename, oldest first', () => {
  const sessions = [
    { date: '2026-11-09', day: 'Push', exercises: [{ exerciseId: 'ex_1', name: 'New name', sets: [set(40, 9)] }] },
    { date: '2026-11-02', day: 'Push', exercises: [{ exerciseId: 'ex_1', name: 'Old name', sets: [set(40, 8)] }] },
  ];
  const found = lastEntriesFor(sessions, 'ex_1', 'New name', 2);
  assert.deepEqual(found.map(e => e.date), ['2026-11-02', '2026-11-09']);
});
