// Google Sheet sync, with a fake network so nothing leaves this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync, sessionRows, programRows } from '../js/sync.js';
import { freshStore, session } from './helpers.mjs';

// Records every request and answers with whatever `reply` returns for it.
function fakeFetch(reply = () => ({ ok: true })) {
  const calls = [];
  const impl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const answer = reply(body);
    if (answer instanceof Error) throw answer;
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  return { impl, calls };
}

function setup(reply) {
  const store = freshStore();
  store.loadProgram();          // seeds the default program...
  store.clearProgramDirty();    // ...which we don't want counted as an edit here
  store.saveSyncSettings({ url: 'https://example.test/exec', secret: 's3cret' });
  const net = fakeFetch(reply);
  const sync = createSync({ store, fetchImpl: net.impl, pauseImpl: async () => {} });
  return { store, sync, calls: net.calls };
}

// What an up-to-date script answers.
const currentScript = body => (body.kind === 'plan' ? { ok: true, plan: body.planRows.length } : { ok: true });
// A script from before the Plan tab: it doesn't know `kind: 'plan'`, treats the
// request as a session with no rows, and says ok without a `plan` count.
const oldScript = () => ({ ok: true });

test('plan rows are sent as planRows, never as rows', () => {
  const { store, sync, calls } = setup(currentScript);
  store.updatePlanDay('2026-11-18', { day: 'Pull' });

  return sync.flush().then(result => {
    assert.deepEqual({ sent: result.sent, failed: result.failed }, { sent: 1, failed: 0 });
    assert.equal(calls.length, 1);
    const body = calls[0].body;
    assert.equal(body.kind, 'plan');
    assert.equal(body.secret, 's3cret');
    assert.ok(Array.isArray(body.planRows));
    assert.equal(body.planRows[0].date, '2026-11-18');
    assert.equal(body.planRows[0].planned, 'Pull');
    // An old script reads `rows` as set data and would append these to the
    // Sets tab as junk — so the key must not be there at all.
    assert.equal('rows' in body, false);
    assert.equal(store.loadPlanDirty(), false);
  });
});

test('an old script: the plan is reported as not saved, but it is not a session failure', async () => {
  const { store, sync, calls } = setup(oldScript);
  store.updatePlanDay('2026-11-16', { day: 'Push' });
  store.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  sync.enqueue('2026-11-16', 'Push');

  const result = await sync.flush();

  // The session went up fine; only the plan didn't.
  assert.equal(result.failed, 0);
  assert.equal(result.sent, 1);
  assert.deepEqual(store.loadSyncQueue(), []);
  assert.match(store.loadSyncError(), /^Plan not saved — update the Apps Script/);
  assert.equal(store.loadPlanDirty(), true, 'still waiting, so it goes again once the script is updated');
  assert.deepEqual(calls.map(c => c.body.kind || 'session'), ['plan', 'session']);
});

test('saving a session re-sends the plan, so "today" can become "done" in the sheet', async () => {
  const { store, sync, calls } = setup(currentScript);
  store.updatePlanDay('2026-11-16', { day: 'Push' });
  await sync.flush();
  calls.length = 0;

  store.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  sync.enqueue('2026-11-16', 'Push');
  await sync.flush();

  const plan = calls.find(c => c.body.kind === 'plan');
  assert.ok(plan, 'plan was sent again');
  assert.equal(plan.body.planRows[0].logged, 'Push');
});

test('a failed session stays queued and its error is kept for Settings', async () => {
  const { store, sync } = setup(() => ({ ok: false, error: 'bad secret' }));
  store.addSession(session('2026-11-16', 'Push', 'Lat Pulldown', [[50, 10]]));
  sync.enqueue('2026-11-16', 'Push');

  const result = await sync.flush();
  assert.equal(result.failed, 1);
  assert.deepEqual(store.loadSyncQueue(), ['2026-11-16|Push']);
  assert.match(store.loadSyncError(), /bad secret/);
});

test('a session deleted after being queued tells the sheet to clear its rows', async () => {
  const { sync, calls } = setup(currentScript);
  sync.enqueue('2026-11-16', 'Push');
  await sync.flush();
  assert.equal(calls[0].body.deleted, true);
  assert.deepEqual(calls[0].body.rows, []);
});

test('nothing is sent without a URL, or when there is nothing to send', async () => {
  const { store, sync, calls } = setup(currentScript);
  assert.deepEqual(await sync.flush(), { sent: 0, failed: 0 });

  store.saveSyncSettings({ url: '', secret: '' });
  store.updatePlanDay('2026-11-18', { day: 'Pull' });
  assert.deepEqual(await sync.flush(), { sent: 0, failed: 0 });
  assert.equal(calls.length, 0);
});

// Queues `count` sessions on consecutive days, all with one logged set.
function queueSessions(store, sync, count) {
  const keys = [];
  for (let i = 0; i < count; i++) {
    const date = new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
    store.addSession(session(date, 'Push', 'Lat Pulldown', [[50, 10]]));
    sync.enqueue(date, 'Push');
    keys.push(`${date}|Push`);
  }
  return keys;
}

test('sessions go up in batches of 20, not one request each', async () => {
  // Each request costs Google ~3.5s of start-up no matter its size, so a full
  // "Sync now" of 57 sessions one-by-one took ~5 minutes — long enough for a
  // phone to freeze the app part-way and fail every send left.
  const { store, sync, calls } = setup(currentScript);
  queueSessions(store, sync, 25);

  const result = await sync.flush();

  assert.deepEqual({ sent: result.sent, failed: result.failed }, { sent: 25, failed: 0 });
  assert.equal(calls.length, 2, '20 + 5');
  assert.equal(calls[0].body.rows.length, 20);
  assert.equal(calls[1].body.rows.length, 5);
  assert.equal(calls[0].body.secret, 's3cret');
  assert.equal('kind' in calls[0].body, false, 'a plain sets request, which every script version accepts');
  assert.deepEqual(store.loadSyncQueue(), []);
});

test('a failed batch keeps only its own sessions queued', async () => {
  let n = 0;
  const { store, sync } = setup(() => (++n === 2 ? new TypeError('Failed to fetch') : { ok: true }));
  const keys = queueSessions(store, sync, 25);

  const result = await sync.flush();

  assert.deepEqual({ sent: result.sent, failed: result.failed }, { sent: 20, failed: 5 });
  assert.deepEqual(store.loadSyncQueue(), keys.slice(20), 'the first batch landed; the second waits');
  assert.match(store.loadSyncError(), /Failed to fetch/);
});

test('a deleted session still goes on its own, alongside a batch', async () => {
  const { store, sync, calls } = setup(currentScript);
  queueSessions(store, sync, 2);
  sync.enqueue('2026-11-16', 'Pull');   // queued, but no such session: deleted

  const result = await sync.flush();

  assert.equal(result.sent, 3);
  const del = calls.filter(c => c.body.deleted === true);
  assert.equal(del.length, 1);
  assert.equal(del[0].body.date, '2026-11-16');
  assert.equal(del[0].body.day, 'Pull');
  assert.deepEqual(store.loadSyncQueue(), []);
});

test('sessionRows: one row per logged set, the note once, and an in-range flag', () => {
  const program = { Pull: [{ id: 'ex_lp', name: 'Lat Pulldown', targetSets: 3, repRange: '8-12', increment: 5 }] };
  const s = session('2026-11-16', 'Pull', 'Lat Pulldown', [[50, 10], [50, 7], [null, null]], { id: 'ex_lp', note: 'elbow ok' });
  const rows = sessionRows(s, program);

  assert.equal(rows.length, 2, 'the empty set is not a row');
  assert.deepEqual(rows.map(r => [r.set, r.kg, r.reps, r.inRange, r.note]), [
    [1, 50, 10, 'Y', 'elbow ok'],
    [2, 50, 7, 'N', ''],
  ]);
});

test('programRows carries the exercise id, in split order', () => {
  const program = {
    Pull: [{ id: 'ex_b', name: 'Row', targetSets: 3, repRange: '8-12', increment: 5 }],
    Push: [{ id: 'ex_a', name: 'Press', targetSets: 3, repRange: '8-12' }],
  };
  const rows = programRows(program, ['Push', 'Pull']);
  assert.deepEqual(rows.map(r => [r.day, r.order, r.exercise, r.increment, r.exerciseId]), [
    ['Push', 1, 'Press', 2.5, 'ex_a'],
    ['Pull', 1, 'Row', 5, 'ex_b'],
  ]);
});
