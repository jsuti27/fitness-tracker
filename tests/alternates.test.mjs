// Alternating exercises (Push A / Push B): which of a pair is due, and what
// the Train tab should show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairFor, dueOf, visibleExercises } from '../js/alternates.js';
import { freshStore, session } from './helpers.mjs';

const incline = { id: 'ex_inc', name: 'Incline DB press', targetSets: 3, repRange: '6-10', alternateWith: 'ex_mcp' };
const machine = { id: 'ex_mcp', name: 'Machine chest press', targetSets: 3, repRange: '8-12', alternateWith: 'ex_inc' };
const fly = { id: 'ex_fly', name: 'Pec Fly Machine', targetSets: 2, repRange: '10-15' };
const push = [incline, machine, fly];

const did = (date, ex) => session(date, 'Push', ex.name, [[20, 10]], { id: ex.id });
const names = items => items.map(i => i.ex.name);

test('pairFor finds the partner on the same day', () => {
  assert.equal(pairFor(push, incline), machine);
  assert.equal(pairFor(push, machine), incline);
  assert.equal(pairFor(push, fly), null);
});

test('a broken link is ignored, so it can never hide a lift', () => {
  // Partner deleted from the day.
  assert.equal(pairFor([incline, fly], incline), null);
  // One-way link: the other side doesn't point back.
  assert.equal(pairFor([incline, { ...machine, alternateWith: undefined }], incline), null);
  // Pointing at itself.
  assert.equal(pairFor([{ ...incline, alternateWith: 'ex_inc' }], { ...incline, alternateWith: 'ex_inc' }), null);
});

test('dueOf: with no history, the one listed first goes first', () => {
  assert.equal(dueOf([], incline, machine, '2026-11-16'), incline);
});

test('dueOf: a lift never done beats one that has been', () => {
  assert.equal(dueOf([did('2026-11-09', incline)], incline, machine, '2026-11-16'), machine);
});

test('dueOf: otherwise whichever was done less recently', () => {
  const sessions = [did('2026-11-02', incline), did('2026-11-09', machine)];
  assert.equal(dueOf(sessions, incline, machine, '2026-11-16'), incline);
  sessions.push(did('2026-11-12', incline));
  assert.equal(dueOf(sessions, incline, machine, '2026-11-16'), machine);
});

test('dueOf only looks at sessions before the date being logged', () => {
  // Logging the 9th late: what happened on the 12th must not change what was due.
  const sessions = [did('2026-11-02', incline), did('2026-11-12', machine)];
  assert.equal(dueOf(sessions, incline, machine, '2026-11-09'), machine);
});

test('Train shows only the due one of a pair, and everything else untouched', () => {
  const items = visibleExercises(push, [did('2026-11-09', incline)], null, '2026-11-16', false);
  assert.deepEqual(names(items), ['Machine chest press', 'Pec Fly Machine']);
  assert.equal(items[0].partner, incline);
  assert.equal(items[0].canSwap, true);
  assert.equal(items[1].partner, null);
});

test('swap shows the other one instead', () => {
  const sessions = [did('2026-11-09', incline)];
  const items = visibleExercises(push, sessions, null, '2026-11-16', id => id === 'ex_inc');
  assert.deepEqual(names(items), ['Incline DB press', 'Pec Fly Machine']);
});

test('a lift with sets already logged in this session is always shown', () => {
  // Machine press was due and one set is logged. Swapping must not hide it —
  // autosave rebuilds the session from what is on screen, so hiding it would
  // delete the set.
  const sessions = [did('2026-11-09', incline)];
  const saved = did('2026-11-16', machine);
  const swapped = visibleExercises(push, sessions, saved, '2026-11-16', id => id === 'ex_inc');
  assert.deepEqual(names(swapped), ['Incline DB press', 'Machine chest press', 'Pec Fly Machine']);
  assert.ok(swapped.slice(0, 2).every(i => i.canSwap === false), 'both are on screen, nothing left to swap to');
});

test('reopening a session shows the one you actually did, not the one that was due', () => {
  // Incline was due, but you swapped and logged the machine press. After the
  // app is closed and reopened the swap is forgotten — the log is what counts.
  const sessions = [did('2026-11-09', machine)];
  const saved = did('2026-11-16', machine);
  const items = visibleExercises(push, sessions, saved, '2026-11-16', false);
  assert.deepEqual(names(items), ['Machine chest press', 'Pec Fly Machine']);
});

test('after swapping and logging, the swapped-in lift stays on its own', () => {
  // Machine press was due; you swapped to incline and logged a set. Coming
  // back to the tab must not bring the machine press back alongside it.
  const sessions = [did('2026-11-09', incline)];
  const saved = did('2026-11-16', incline);
  const items = visibleExercises(push, sessions, saved, '2026-11-16', id => id === 'ex_inc');
  assert.deepEqual(names(items), ['Incline DB press', 'Pec Fly Machine']);
  assert.equal(items[0].canSwap, true);
});

test('a note on its own counts as logged', () => {
  const saved = { date: '2026-11-16', day: 'Push', exercises: [{ exerciseId: 'ex_inc', name: incline.name, note: 'shoulder sore', sets: [] }] };
  const items = visibleExercises(push, [did('2026-11-09', incline)], saved, '2026-11-16', false);
  assert.deepEqual(names(items), ['Incline DB press', 'Pec Fly Machine']);
});

test('without any pairs the list is exactly the program, in order', () => {
  const plain = [fly, { id: 'ex_x', name: 'Dips', targetSets: 3, repRange: '8-12' }];
  const items = visibleExercises(plain, [], null, '2026-11-16', false);
  assert.deepEqual(items.map(i => i.ex), plain);
  assert.ok(items.every(i => i.partner === null));
});

// --- Saving the setting ---

const pushIds = store => Object.fromEntries(store.loadProgram().Push.map(ex => [ex.name, ex]));

test('setAlternate links both exercises, and unlinking clears both', () => {
  const store = freshStore();
  let p = pushIds(store);
  const a = p['Smith Machine Incline Press'].id;
  const b = p['Horizontal Press (Machine/Plate)'].id;

  store.setAlternate('Push', a, b);
  p = pushIds(store);
  assert.equal(p['Smith Machine Incline Press'].alternateWith, b);
  assert.equal(p['Horizontal Press (Machine/Plate)'].alternateWith, a);

  store.setAlternate('Push', b, null);
  p = pushIds(store);
  assert.equal('alternateWith' in p['Smith Machine Incline Press'], false);
  assert.equal('alternateWith' in p['Horizontal Press (Machine/Plate)'], false);
});

test('re-pairing an exercise frees its old partner', () => {
  const store = freshStore();
  let p = pushIds(store);
  const a = p['Smith Machine Incline Press'].id;
  const b = p['Horizontal Press (Machine/Plate)'].id;
  const c = p['Pec Fly Machine'].id;

  store.setAlternate('Push', a, b);
  store.setAlternate('Push', a, c);
  p = pushIds(store);
  assert.equal(p['Smith Machine Incline Press'].alternateWith, c);
  assert.equal(p['Pec Fly Machine'].alternateWith, a);
  assert.equal('alternateWith' in p['Horizontal Press (Machine/Plate)'], false);
});

test('deleting one of a pair unlinks the other', () => {
  const store = freshStore();
  let p = pushIds(store);
  const a = p['Smith Machine Incline Press'].id;
  const b = p['Horizontal Press (Machine/Plate)'].id;
  store.setAlternate('Push', a, b);
  store.deleteExercise('Push', a);
  assert.equal('alternateWith' in pushIds(store)['Horizontal Press (Machine/Plate)'], false);
});

test('the pairing survives a backup and restore, and other settings are untouched', () => {
  const a = freshStore();
  const p = pushIds(a);
  const x = p['Smith Machine Incline Press'].id;
  const y = p['Horizontal Press (Machine/Plate)'].id;
  a.setAlternate('Push', x, y);

  const b = freshStore();
  b.importJSON(a.exportJSON());
  assert.deepEqual(b.loadProgram(), a.loadProgram());
  assert.equal(pushIds(b)['Smith Machine Incline Press'].alternateWith, y);
});

test('a program saved before this feature loads unchanged, with nothing paired', () => {
  const old = { Push: [{ id: 'ex_1', name: 'Bench', targetSets: 3, repRange: '8-12', increment: 2.5 }] };
  const store = freshStore({ 'ht.program': JSON.stringify(old), 'ht.dayTypes': '["Push"]' });
  assert.deepEqual(store.loadProgram(), old);
  assert.deepEqual(names(visibleExercises(store.loadProgram().Push, [], null, '2026-11-16', false)), ['Bench']);
});

test('pasting a program keeps its pairings and rest times', () => {
  const store = freshStore();
  store.importProgram(JSON.stringify({
    program: {
      Push: [
        { id: 'ex_a', name: 'Incline DB press', targetSets: 3, repRange: '6-10', alternateWith: 'ex_b', restSeconds: 150 },
        { id: 'ex_b', name: 'Machine chest press', targetSets: 3, repRange: '8-12', alternateWith: 'ex_a' },
      ],
    },
  }));
  const [a, b] = store.loadProgram().Push;
  assert.equal(a.alternateWith, 'ex_b');
  assert.equal(b.alternateWith, 'ex_a');
  assert.equal(a.restSeconds, 150);
});
