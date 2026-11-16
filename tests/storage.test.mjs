// Saved data: the two promises that matter most are "loading a program never
// detaches your history" and "a backup restores what it backed up".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../js/storage.js';
import { fakeBackend, freshStore, session } from './helpers.mjs';

const idOf = (store, name) => Object.values(store.loadProgram()).flat().find(ex => ex.name === name)?.id;

test('importProgram reuses the id of a lift you already have, matched by name', () => {
  const store = freshStore();
  const before = idOf(store, 'Lat Pulldown');
  assert.ok(before);

  const result = store.importProgram(JSON.stringify({
    dayTypes: ['Upper', 'Lower'],
    program: {
      Upper: [
        { name: 'lat pulldown ', targetSets: 3, repRange: '8-12' }, // case and spacing differ
        { name: 'Brand New Lift', targetSets: 2, repRange: '10-15' },
      ],
      Lower: [{ name: 'Leg Press', targetSets: 3, repRange: '8-15', increment: 5 }],
    },
  }));

  assert.deepEqual(result, { ok: true, days: 2 });
  assert.deepEqual(store.loadDayTypes(), ['Upper', 'Lower']);
  const upper = store.loadProgram().Upper;
  assert.equal(upper[0].id, before, 'the existing lift kept its id, so its history stays attached');
  assert.match(upper[1].id, /^ex_/);
  assert.notEqual(upper[1].id, before);
  assert.equal(upper[1].increment, 2.5, 'a missing increment gets the default');
});

test('importProgram gives a lift listed on two days one shared id', () => {
  const store = freshStore();
  store.importProgram(JSON.stringify({
    program: {
      Push: [{ name: 'Cable Lateral Raise', targetSets: 3, repRange: '12-20' }],
      Pull: [{ name: 'Cable Lateral Raise', targetSets: 3, repRange: '12-20' }],
    },
  }));
  const p = store.loadProgram();
  assert.equal(p.Push[0].id, p.Pull[0].id);
});

test('importProgram never touches logged sessions or the plan', () => {
  const store = freshStore();
  store.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  store.updatePlanDay('2026-11-18', { day: 'Pull' });

  store.importProgram(JSON.stringify({ program: { Upper: [{ name: 'Lat Pulldown', targetSets: 3, repRange: '8-12' }] } }));

  assert.equal(store.loadSessions().length, 1);
  assert.deepEqual(store.loadPlan(), { '2026-11-18': { day: 'Pull' } });
});

test('importProgram rejects junk without changing anything', () => {
  const store = freshStore();
  const before = JSON.stringify(store.loadProgram());
  assert.equal(store.importProgram('not json').ok, false);
  assert.equal(store.importProgram('{"sessions":[]}').ok, false);
  assert.equal(store.importProgram('{"program":{}}').ok, false);
  assert.equal(JSON.stringify(store.loadProgram()), before);
});

test('export then import on a fresh phone restores program, sessions, plan and planLocks', () => {
  const a = freshStore();
  a.saveWorkoutStart('2026-10-05');
  a.addDayType('Arms');
  a.addExercise('Arms', { name: 'Bayesian curls', targetSets: 3, repRange: '10-15', increment: 2.5, restSeconds: 90 });
  a.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10], [50, 9]], { note: 'felt strong' }));
  a.updatePlanDay('2026-11-16', { day: 'Push' });
  a.updatePlanDay('2026-11-18', { day: 'Pull', reason: 'Work', note: 'late meeting' });
  a.setWeekLocked('2026-11-16', true);
  a.setWeekLocked('2026-11-16', false); // one unlock, which must survive the trip
  a.setWeekLocked('2026-11-16', true);

  const b = freshStore();
  assert.deepEqual(b.importJSON(a.exportJSON()), { ok: true });

  assert.deepEqual(b.loadProgram(), a.loadProgram());
  assert.deepEqual(b.loadDayTypes(), a.loadDayTypes());
  assert.deepEqual(b.loadSessions(), a.loadSessions());
  assert.equal(b.loadWorkoutStart(), '2026-10-05');
  assert.deepEqual(b.loadPlan(), a.loadPlan());
  assert.deepEqual(b.loadPlanLocks(), a.loadPlanLocks());
  assert.equal(b.loadPlanLocks()['2026-11-16'].unlocks, 1);
});

test('a backup made before the Plan tab existed still restores, leaving the plan alone', () => {
  const store = freshStore();
  store.updatePlanDay('2026-11-18', { day: 'Pull' });
  const old = JSON.stringify({
    version: 2,
    program: { Push: [{ id: 'ex_old', name: 'Bench', targetSets: 3, repRange: '8-12', increment: 2.5 }] },
    sessions: [session('2026-01-05', 'Push', 'Bench', [[60, 8]], { id: 'ex_old' })],
    targets: { protein: 150 }, // from the macro-tracking days; ignored, not rejected
  });
  assert.deepEqual(store.importJSON(old), { ok: true });
  assert.equal(store.loadProgram().Push[0].id, 'ex_old');
  assert.equal(store.loadSessions().length, 1);
  assert.deepEqual(store.loadPlan(), { '2026-11-18': { day: 'Pull' } });
});

test('data saved by the app today is stored under the same ht.* keys', () => {
  // The keys are the contract with every phone that already has the app.
  const backend = fakeBackend();
  const store = createStorage(backend);
  store.loadProgram();
  store.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  store.updatePlanDay('2026-11-16', { day: 'Push' });
  store.setWeekLocked('2026-11-16', true);
  store.saveWorkoutStart('2026-10-05');
  store.saveDayTypes(['Push', 'Pull', 'Legs']);

  for (const key of ['ht.program', 'ht.sessions', 'ht.plan', 'ht.planLocks', 'ht.workoutStart', 'ht.dayTypes']) {
    assert.ok(backend.keys().includes(key), `${key} missing`);
  }
});

test('upsertSession keeps one session per date and day, and clearing it removes it', () => {
  const store = freshStore();
  store.upsertSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  store.upsertSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 12]]));
  assert.equal(store.loadSessions().length, 1);
  assert.equal(store.loadSessions()[0].exercises[0].sets[0].reps, 12);

  store.upsertSession({ date: '2026-11-16', day: 'Push', exercises: [] });
  assert.equal(store.loadSessions().length, 0);
});
