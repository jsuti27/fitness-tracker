// The weekly planner. All dates sit around Monday 16 Nov 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  weekStart, dayStatus, weekSummary, commitmentStreak, suggestDay,
  heatmapWeeks, attendanceStats, tileStats, sessionsByDate, planRows,
} from '../js/plan.js';
import { session } from './helpers.mjs';

const PPL = ['Push', 'Pull', 'Legs'];
const logged = (date, day = 'Push') => session(date, day, 'Leg Press', [[100, 10], [100, 10]]);

test('weekStart is the Monday of that week', () => {
  assert.equal(weekStart('2026-11-16'), '2026-11-16'); // a Monday is its own start
  assert.equal(weekStart('2026-11-18'), '2026-11-16'); // Wednesday
  assert.equal(weekStart('2026-11-22'), '2026-11-16'); // Sunday closes the week, it doesn't open one
  assert.equal(weekStart('2026-11-01'), '2026-10-26'); // across a month boundary
});

test('dayStatus covers all six outcomes', () => {
  const today = '2026-11-18';
  const plan = { day: 'Push' };
  assert.equal(dayStatus('2026-11-17', plan, ['Push'], today), 'done');
  // Swapping Pull for Push still means you turned up.
  assert.equal(dayStatus('2026-11-17', plan, ['Pull'], today), 'done');
  assert.equal(dayStatus('2026-11-17', plan, [], today), 'missed');
  assert.equal(dayStatus('2026-11-18', plan, [], today), 'today');
  assert.equal(dayStatus('2026-11-19', plan, [], today), 'planned');
  assert.equal(dayStatus('2026-11-17', null, ['Legs'], today), 'bonus');
  assert.equal(dayStatus('2026-11-17', null, [], today), 'rest');
});

test('weekSummary counts planned, done, missed and bonus days', () => {
  const plan = {
    '2026-11-09': { day: 'Push' },
    '2026-11-11': { day: 'Pull' },
    '2026-11-13': { day: 'Legs' },
  };
  const byDate = sessionsByDate([logged('2026-11-09'), logged('2026-11-13', 'Legs'), logged('2026-11-14', 'Pull')]);
  const w = weekSummary('2026-11-09', plan, byDate, '2026-11-18');

  assert.equal(w.planned, 3);
  assert.equal(w.done, 2);
  assert.equal(w.missed, 1);
  assert.equal(w.bonus, 1);
  assert.equal(w.pct, 67);
  assert.equal(w.complete, true);
  assert.deepEqual(w.days.map(d => d.status), ['done', 'rest', 'missed', 'rest', 'done', 'bonus', 'rest']);
});

test('weekSummary: a week with nothing planned has no percentage', () => {
  const w = weekSummary('2026-11-09', {}, sessionsByDate([]), '2026-11-18');
  assert.equal(w.planned, 0);
  assert.equal(w.pct, null);
});

// Two fully-hit weeks (2 Nov and 9 Nov), nothing planned the week before.
const twoGoodWeeks = () => ({
  plan: {
    '2026-11-02': { day: 'Push' }, '2026-11-04': { day: 'Pull' },
    '2026-11-09': { day: 'Push' }, '2026-11-11': { day: 'Pull' },
  },
  sessions: [logged('2026-11-02'), logged('2026-11-04'), logged('2026-11-09'), logged('2026-11-11')],
});

test('commitmentStreak counts finished weeks where every planned day was hit', () => {
  const { plan, sessions } = twoGoodWeeks();
  assert.equal(commitmentStreak(plan, sessionsByDate(sessions), '2026-11-18'), 2);
});

test('commitmentStreak: days still ahead this week neither add nor break', () => {
  const { plan, sessions } = twoGoodWeeks();
  plan['2026-11-16'] = { day: 'Push' };
  plan['2026-11-20'] = { day: 'Pull' };
  sessions.push(logged('2026-11-16'));
  assert.equal(commitmentStreak(plan, sessionsByDate(sessions), '2026-11-18'), 2);
});

test('commitmentStreak: this week counts once every planned day is done', () => {
  const { plan, sessions } = twoGoodWeeks();
  plan['2026-11-16'] = { day: 'Push' };
  plan['2026-11-17'] = { day: 'Pull' };
  sessions.push(logged('2026-11-16'), logged('2026-11-17'));
  assert.equal(commitmentStreak(plan, sessionsByDate(sessions), '2026-11-18'), 3);
});

test('commitmentStreak: a miss this week breaks it straight away', () => {
  const { plan, sessions } = twoGoodWeeks();
  plan['2026-11-17'] = { day: 'Push' };
  assert.equal(commitmentStreak(plan, sessionsByDate(sessions), '2026-11-18'), 0);
});

test('commitmentStreak: a past week with a miss stops the count there', () => {
  const { plan, sessions } = twoGoodWeeks();
  plan['2026-11-06'] = { day: 'Legs' }; // planned in the 2 Nov week, never logged
  assert.equal(commitmentStreak(plan, sessionsByDate(sessions), '2026-11-18'), 1);
});

test('suggestDay rotates through the split from the most recent workout', () => {
  assert.equal(suggestDay('2026-11-18', {}, [], PPL), 'Push');
  assert.equal(suggestDay('2026-11-18', {}, [logged('2026-11-16', 'Push')], PPL), 'Pull');
  assert.equal(suggestDay('2026-11-18', {}, [logged('2026-11-16', 'Legs')], PPL), 'Push'); // wraps round
});

test('suggestDay counts planned days too, and ignores anything on or after the date', () => {
  const sessions = [logged('2026-11-16', 'Push')];
  // Pull is planned for the 17th, so the 18th should offer Legs, not Pull again.
  assert.equal(suggestDay('2026-11-18', { '2026-11-17': { day: 'Pull' } }, sessions, PPL), 'Legs');
  assert.equal(suggestDay('2026-11-18', { '2026-11-19': { day: 'Legs' } }, sessions, PPL), 'Pull');
  assert.equal(suggestDay('2026-11-18', {}, [], []), null);
});

test('heatmapWeeks is a rectangle of Mon-Sun weeks ending with the current one', () => {
  const sessions = [logged('2026-11-10'), logged('2026-11-16', 'Pull')];
  const plan = { '2026-11-12': { day: 'Legs' } }; // planned, never logged
  const grid = heatmapWeeks(sessions, plan, '2026-11-18', 2);

  assert.equal(grid.length, 2);
  assert.ok(grid.every(week => week.length === 7));
  assert.equal(grid[0][0].date, '2026-11-09');
  assert.equal(grid[1][0].date, '2026-11-16');

  const day = date => grid.flat().find(d => d.date === date);
  assert.equal(day('2026-11-10').sets, 2);
  assert.deepEqual(day('2026-11-16').logged, ['Pull']);
  assert.equal(day('2026-11-12').missed, true);
  assert.equal(day('2026-11-18').today, true);
  assert.equal(day('2026-11-19').future, true);
  assert.equal(day('2026-11-17').future, false);
});

test('attendanceStats: days, weekly average and the longest gap', () => {
  const sessions = [logged('2026-11-02', 'Push'), logged('2026-11-04', 'Pull'), logged('2026-11-11', 'Legs')];
  const a = attendanceStats(sessions, '2026-11-18');

  assert.equal(a.days, 3);
  assert.equal(a.sessions, 3);
  assert.equal(a.weeks, 3);
  assert.equal(a.perWeek, 1);
  assert.deepEqual(a.perDay, { Push: 1, Pull: 1, Legs: 1 });
  // The week since the last session beats the 6-day gap inside the history.
  assert.equal(a.gap.days, 7);
  assert.equal(a.gap.from, '2026-11-12');
  assert.equal(a.gap.to, '2026-11-18');
  assert.equal(a.gap.ongoing, true);
});

test('attendanceStats is null before anything is logged', () => {
  assert.equal(attendanceStats([], '2026-11-18'), null);
});

test('tileStats: the four headline numbers on the Plan tab', () => {
  const sessions = [
    logged('2026-10-05', 'Push'),            // older than 28 days, and last month
    logged('2026-11-02', 'Push'),
    logged('2026-11-04', 'Pull'),
    logged('2026-11-11', 'Legs'),
    logged('2026-11-25', 'Push'),            // in the future — must not count
  ];
  const t = tileStats(sessions, '2026-11-18');
  assert.equal(t.last4, 0.8);                // 3 gym days / 4 weeks, to 1 decimal
  assert.equal(t.thisMonth, 3);
  assert.equal(t.days, 4);
  assert.equal(t.lifted, 4 * 2 * 100 * 10);  // 4 sessions x 2 sets x 100kg x 10
});

test('planRows only reports a miss reason on days that were actually missed', () => {
  const plan = {
    '2026-11-09': { day: 'Push', reason: 'Work' },  // logged after all
    '2026-11-11': { day: 'Pull', reason: 'Tired' }, // missed
  };
  const rows = planRows(plan, [logged('2026-11-09')], '2026-11-18');
  assert.deepEqual(rows.map(r => [r.date, r.weekday, r.status, r.reason]), [
    ['2026-11-09', 'Mon', 'done', ''],
    ['2026-11-11', 'Wed', 'missed', 'Tired'],
  ]);
});
