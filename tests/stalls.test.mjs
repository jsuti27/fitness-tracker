// Stalled-lift detection on histories shaped like real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stallFor, estimatedMax } from '../js/stalls.js';
import { weekly, set } from './helpers.mjs';

test('incline press stuck at 20kg for 7 sessions after earning the jump: go up to 22.5', () => {
  const incline = { id: 'ex_inc', name: 'Incline press - Dumbbell', targetSets: 3, repRange: '6-10', increment: 2.5 };
  // Session 1 hits 10 on the top set — the jump is earned. The next seven
  // repeat 20kg and never beat it.
  const sessions = weekly('2026-09-07', 'Push', incline.name, [
    [[20, 10], [20, 9], [20, 8]],
    [[20, 10], [20, 8], [20, 8]],
    [[20, 10], [20, 9], [20, 7]],
    [[20, 9], [20, 9], [20, 8]],
    [[20, 10], [20, 8], [20, 7]],
    [[20, 10], [20, 9], [20, 8]],
    [[20, 9], [20, 8], [20, 8]],
    [[20, 10], [20, 9], [20, 7]],
  ], incline.id);

  const stall = stallFor(sessions, incline);
  assert.ok(stall, 'expected a stall');
  assert.equal(stall.kind, 'earned');
  assert.equal(stall.target, 22.5);
  assert.equal(stall.sinceBest, 7);
  assert.equal(stall.bestDate, '2026-09-07');
  assert.match(stall.tip, /22\.5kg/);
});

test('reps falling at the same weight: fading, with a deload rounded to the increment', () => {
  const row = { id: 'ex_row', name: 'Seated Cable Row', targetSets: 3, repRange: '8-12', increment: 2.5 };
  const sessions = weekly('2026-10-05', 'Pull', row.name, [
    [[40, 11], [40, 10], [40, 9]],
    [[40, 10], [40, 9], [40, 9]],
    [[40, 9], [40, 9], [40, 8]],
    [[40, 9], [40, 8], [40, 7]],
  ], row.id);

  const stall = stallFor(sessions, row);
  assert.ok(stall, 'expected a stall');
  assert.equal(stall.kind, 'fading');
  // 90% of 40 is 36, which no dumbbell rack or stack offers — 35 is loadable.
  assert.match(stall.tip, /deload to 35kg/);
});

test('fewer than 4 sessions is never a stall — not enough to judge', () => {
  const row = { id: 'ex_row', name: 'Seated Cable Row', targetSets: 3, repRange: '8-12', increment: 2.5 };
  const sessions = weekly('2026-10-05', 'Pull', row.name, [
    [[40, 11], [40, 10], [40, 9]],
    [[40, 10], [40, 9], [40, 9]],
    [[40, 9], [40, 9], [40, 8]],
  ], row.id);
  assert.equal(stallFor(sessions, row), null);
});

test('a lift still setting new bests is not stalled', () => {
  const press = { id: 'ex_p', name: 'Leg Press', targetSets: 3, repRange: '8-15', increment: 5 };
  const sessions = weekly('2026-10-05', 'Legs', press.name, [
    [[100, 10], [100, 9], [100, 8]],
    [[100, 11], [100, 10], [100, 9]],
    [[100, 12], [100, 11], [100, 10]],
    [[105, 10], [105, 9], [105, 8]],
    [[105, 12], [105, 10], [105, 9]],
  ], press.id);
  assert.equal(stallFor(sessions, press), null);
});

test('a jump that is a big slice of the load gets the "widen the range" advice', () => {
  const raise = { id: 'ex_lr', name: 'Lateral raise', targetSets: 3, repRange: '12-20', increment: 2.5 };
  const sessions = weekly('2026-10-05', 'Pull', raise.name, [
    [[7.5, 15], [7.5, 14], [7.5, 13]],
    [[7.5, 15], [7.5, 14], [7.5, 13]],
    [[7.5, 15], [7.5, 14], [7.5, 13]],
    [[7.5, 15], [7.5, 14], [7.5, 13]],
  ], raise.id);
  assert.equal(stallFor(sessions, raise).kind, 'jump');
});

test('estimated max compares weight and reps fairly, and ignores unfinished sets', () => {
  assert.ok(estimatedMax(set(50, 7)) > estimatedMax(set(45, 8)));
  assert.equal(estimatedMax(set(50, null)), 0);
  assert.equal(estimatedMax(set(50, 0)), 0);
});
