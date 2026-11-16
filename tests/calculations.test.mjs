// Small pure helpers the screens lean on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateNotice, programWeek, addDays, daysBetween, bestSet, localISO } from '../js/calculations.js';

test('updateNotice announces a new version once, by its short name', () => {
  assert.equal(updateNotice('health-tracker-v21', 'health-tracker-v22'), 'v22');
});

test('updateNotice stays quiet on the same version and on a first install', () => {
  assert.equal(updateNotice('health-tracker-v22', 'health-tracker-v22'), null);
  assert.equal(updateNotice(null, 'health-tracker-v22'), null);
  assert.equal(updateNotice('', 'health-tracker-v22'), null);
});

test('programWeek counts from the start date, and is 0 before it', () => {
  assert.equal(programWeek('2026-11-02', '2026-11-02'), 1);
  assert.equal(programWeek('2026-11-02', '2026-11-08'), 1);
  assert.equal(programWeek('2026-11-02', '2026-11-09'), 2);
  assert.equal(programWeek('2026-11-02', '2026-11-01'), 0);
});

test('date arithmetic crosses months, years and daylight-saving changes cleanly', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2026-10-03', 1), '2026-10-04'); // DST starts in south-east Australia
  assert.equal(daysBetween('2026-10-01', '2026-10-08'), 7);
});

test('the local date is used, not UTC — an early-morning session belongs to that morning', () => {
  // 7am local on the 16th. In a timezone ahead of UTC, toISOString() would
  // still say the 15th.
  assert.equal(localISO(new Date(2026, 10, 16, 7, 0)), '2026-11-16');
});

test('bestSet is the heaviest set, with reps breaking a tie', () => {
  assert.deepEqual(bestSet([{ weight: 40, reps: 8 }, { weight: 42.5, reps: 6 }, { weight: 42.5, reps: 7 }]), { weight: 42.5, reps: 7 });
  assert.equal(bestSet([{ weight: null, reps: 8 }]), null);
});
