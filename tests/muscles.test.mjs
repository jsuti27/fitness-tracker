// Which muscles an exercise name maps to, and the weekly sets-per-muscle tally.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { musclesFor, weeklyMuscleSets, MUSCLES } from '../js/muscles.js';
import { DEFAULT_PROGRAM } from '../js/program.js';
import { session } from './helpers.mjs';

// The muscle that should get the full set (weight 1) for each lift. Helpers at
// 0.5 are checked separately below for the lifts where they matter most.
const MAIN_MUSCLE = {
  // Seed program
  'Pec Fly Machine': 'Chest',
  'Smith Machine Incline Press': 'Chest',
  'Horizontal Press (Machine/Plate)': 'Chest',
  'Tricep Extension (Rope)': 'Triceps',
  'DB Front Raise': 'Front delts',
  'Machine Shoulder Press': 'Front delts',
  'Lat Pullover (Rope)': 'Back',
  'Lat Pulldown': 'Back',
  'Seated Cable Row': 'Back',
  'DB Preacher Curl': 'Biceps',
  'Standing DB Lateral Raise': 'Side delts',
  'Standing Calf Raise': 'Calves',
  'Lying Leg Curl': 'Hamstrings',
  'Leg Extension': 'Quads',
  'BB Hip Thrust': 'Glutes',
  'Leg Press': 'Quads',
  'BB RDL': 'Hamstrings',
  // Lifts in day-to-day use that aren't in the seed
  'Incline press - Dumbbell': 'Chest',
  'DB shoulder Press': 'Front delts',
  'Cable Lateral Raise': 'Side delts',
  'Lateral raise': 'Side delts',
  'Delt fly': 'Rear delts',
  'Face Pull': 'Rear delts',
  'Machine Row': 'Back',
  'Barbell Preacher Curl': 'Biceps',
  'Hammer curls': 'Biceps',
  'Seated Leg Curl': 'Hamstrings',
  'Seated Calf Raise': 'Calves',
  'Hip abductors': 'Glutes',
  'Bayesian curls': 'Biceps',
  'DB RDL': 'Hamstrings',
  'Incline DB curl': 'Biceps',
  'Machine chest press': 'Chest',
  'Single-arm cable row': 'Back',
};

test('every exercise maps to a real muscle with the right one in the lead', () => {
  for (const [name, main] of Object.entries(MAIN_MUSCLE)) {
    const m = musclesFor(name);
    assert.equal(m[main], 1, `${name} should count a full set for ${main}, got ${JSON.stringify(m)}`);
    assert.equal(m.Other, undefined, `${name} fell through to "Other"`);
    for (const muscle of Object.keys(m)) assert.ok(MUSCLES.includes(muscle), `${name}: unknown muscle ${muscle}`);
  }
});

test('every lift in the seed program is covered by the table above', () => {
  // Guards the table: add a lift to the seed and this fails until it's listed.
  for (const list of Object.values(DEFAULT_PROGRAM)) {
    for (const ex of list) assert.ok(ex.name in MAIN_MUSCLE, `${ex.name} is not in the test table`);
  }
});

test('the five recently added lifts map exactly as intended', () => {
  assert.deepEqual(musclesFor('Bayesian curls'), { Biceps: 1 });
  assert.deepEqual(musclesFor('DB RDL'), { Hamstrings: 1, Glutes: 0.5 });
  // "Incline" must not drag a curl into the chest-press rule.
  assert.deepEqual(musclesFor('Incline DB curl'), { Biceps: 1 });
  assert.deepEqual(musclesFor('Machine chest press'), { Chest: 1, 'Front delts': 0.5, Triceps: 0.5 });
  assert.deepEqual(musclesFor('Single-arm cable row'), { Back: 1, Biceps: 0.5, 'Rear delts': 0.5 });
});

test('a tricep press-down is triceps, not a chest press', () => {
  assert.deepEqual(musclesFor('Tricep press down'), { Triceps: 1 });
});

test('an unknown exercise counts under "Other" rather than vanishing', () => {
  assert.deepEqual(musclesFor('Farmer carry'), { Other: 1 });
  assert.deepEqual(musclesFor(''), { Other: 1 });
});

test('weeklyMuscleSets totals full and half sets for one Mon-Sun week', () => {
  const sessions = [
    // 3 sets: Chest 3, Front delts 1.5, Triceps 1.5
    session('2026-11-16', 'Push', 'Machine chest press', [[50, 10], [50, 9], [50, 8]]),
    // 2 sets: Chest 2
    session('2026-11-16', 'Push', 'Pec Fly Machine', [[40, 12], [40, 12]]),
    // 3 sets: Back 3, Biceps 1.5, Rear delts 1.5
    session('2026-11-18', 'Pull', 'Single-arm cable row', [[30, 10], [30, 10], [30, 9]]),
    // 2 sets, but one has no reps — only the finished one counts: Biceps 1
    session('2026-11-18', 'Pull', 'Bayesian curls', [[10, 12], [10, null]]),
    // Sunday is still this week
    session('2026-11-22', 'Legs', 'DB RDL', [[20, 10], [20, 10]]),
    // The Monday after is not
    session('2026-11-23', 'Push', 'Machine chest press', [[50, 10]]),
    // Nor is the Sunday before
    session('2026-11-15', 'Push', 'Machine chest press', [[50, 10]]),
  ];
  const rows = weeklyMuscleSets(sessions, '2026-11-16');
  const sets = Object.fromEntries(rows.map(r => [r.muscle, r.sets]));

  assert.deepEqual(rows.map(r => r.muscle), MUSCLES); // fixed order, no "Other" row
  assert.equal(sets.Chest, 5);
  assert.equal(sets['Front delts'], 1.5);
  assert.equal(sets.Triceps, 1.5);
  assert.equal(sets.Back, 3);
  assert.equal(sets.Biceps, 2.5);
  assert.equal(sets['Rear delts'], 1.5);
  assert.equal(sets.Hamstrings, 2);
  assert.equal(sets.Glutes, 1);
  assert.equal(sets.Quads, 0);

  const chest = rows.find(r => r.muscle === 'Chest');
  assert.deepEqual(chest.from, [
    { name: 'Machine chest press', sets: 3 },
    { name: 'Pec Fly Machine', sets: 2 },
  ]);
});

test('weeklyMuscleSets adds an "Other" row only when something unmapped was trained', () => {
  const rows = weeklyMuscleSets([session('2026-11-16', 'Push', 'Farmer carry', [[40, 1]])], '2026-11-16');
  assert.equal(rows.at(-1).muscle, 'Other');
  assert.equal(rows.at(-1).sets, 1);
});
