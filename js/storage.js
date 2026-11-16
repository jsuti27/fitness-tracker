// Persistence layer. The backing store (localStorage in the browser, a fake in
// tests) is injected, so this whole module is unit-testable.

import {
  DEFAULT_PROGRAM, DEFAULT_WORKOUT_START, DEFAULT_INCREMENT,
  newExerciseId, seedProgram, programNeedsSeeding, DEFAULT_DAY_TYPES,
} from './program.js';

const KEYS = {
  program: 'ht.program',
  sessions: 'ht.sessions',
  workoutStart: 'ht.workoutStart',
  syncSettings: 'ht.syncSettings',
  syncQueue: 'ht.syncQueue',
  syncedAt: 'ht.syncedAt',
  syncError: 'ht.syncError',
  dayTypes: 'ht.dayTypes',
  programDirty: 'ht.programDirty',
  rest: 'ht.rest',
  plan: 'ht.plan',
  planLocks: 'ht.planLocks',
  planDirty: 'ht.planDirty',
};

// Remove the "alternates with" link from every exercise that is one of `ids`
// or points at one of them. The field is deleted rather than set to null, so
// an unpaired exercise is stored exactly as it was before the feature existed.
function unlink(list, ids) {
  return list.map(ex => {
    if (!('alternateWith' in ex)) return ex;
    if (!ids.includes(ex.id) && !ids.includes(ex.alternateWith)) return ex;
    const { alternateWith, ...rest } = ex;
    return rest;
  });
}

// A session is identified by the day it was done and which day type it was.
export const sessionKey = (date, day) => `${date}|${day}`;

export function createStorage(backend) {
  return {
    // --- Workout program (templates) ---
    // Seeds from the defaults on first use and writes the result back, so the
    // generated exercise ids are stable from then on. Also backfills programs
    // saved before ids and increments existed.
    loadProgram() {
      const raw = backend.getItem(KEYS.program);
      if (!raw) {
        const seeded = seedProgram(DEFAULT_PROGRAM);
        this.saveProgram(seeded);
        return seeded;
      }
      const stored = JSON.parse(raw);
      if (programNeedsSeeding(stored)) {
        const seeded = seedProgram(stored);
        this.saveProgram(seeded);
        return seeded;
      }
      return stored;
    },
    // Flagging here rather than at each mutation's call site means a CRUD
    // method added later cannot forget to mark the program as needing a sync —
    // every one of them funnels through saveProgram.
    saveProgram(program) {
      backend.setItem(KEYS.program, JSON.stringify(program));
      this.markProgramDirty();
    },
    addExercise(day, { name, targetSets, repRange, increment, restSeconds }) {
      const program = this.loadProgram();
      const exercise = {
        id: newExerciseId(),
        name,
        targetSets: Number(targetSets) || 1,
        repRange: String(repRange),
        increment: increment == null ? DEFAULT_INCREMENT : Number(increment),
        // Left unset on purpose when not given. rest-timer.js then derives it
        // from the rep range, so existing programs need no migration and the
        // default keeps tracking the rep range if that is later edited.
        ...(restSeconds == null ? {} : { restSeconds: Number(restSeconds) }),
      };
      program[day] = [...(program[day] || []), exercise];
      this.saveProgram(program);
      return exercise;
    },
    updateExercise(day, id, patch) {
      const program = this.loadProgram();
      program[day] = (program[day] || []).map(ex =>
        ex.id === id ? { ...ex, ...patch } : ex);
      this.saveProgram(program);
      return program;
    },
    deleteExercise(day, id) {
      const program = this.loadProgram();
      // Its alternate (if any) goes back to being an ordinary lift, rather
      // than keeping a link to something that no longer exists.
      program[day] = unlink((program[day] || []).filter(ex => ex.id !== id), [id]);
      this.saveProgram(program);
      return program;
    },
    // Link two exercises on a day as alternates (see alternates.js), or pass
    // partnerId = null to unlink. Both sides are always written together, and
    // anything either of them was paired with before is freed — an exercise
    // can only alternate with one other.
    setAlternate(day, id, partnerId) {
      const program = this.loadProgram();
      const list = unlink(program[day] || [], [id, partnerId].filter(Boolean));
      const valid = partnerId && partnerId !== id
        && list.some(ex => ex.id === id) && list.some(ex => ex.id === partnerId);
      program[day] = valid
        ? list.map(ex =>
            ex.id === id ? { ...ex, alternateWith: partnerId }
            : ex.id === partnerId ? { ...ex, alternateWith: id }
            : ex)
        : list;
      this.saveProgram(program);
      return program;
    },
    // delta -1 moves up, +1 moves down. Clamps at the ends.
    moveExercise(day, id, delta) {
      const program = this.loadProgram();
      const list = program[day] || [];
      const i = list.findIndex(ex => ex.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return program;
      [list[i], list[j]] = [list[j], list[i]];
      this.saveProgram(program);
      return program;
    },
    // --- Day types (the split itself) ---
    // Push/Pull/Legs and Upper/Lower are the same shape with different day
    // names, so the split is data, not something the app hard-codes.
    loadDayTypes() {
      const raw = backend.getItem(KEYS.dayTypes);
      if (raw) {
        const days = JSON.parse(raw);
        if (Array.isArray(days) && days.length) return days;
      }
      // Older installs have no day list — derive it from the program they have.
      const stored = backend.getItem(KEYS.program);
      if (stored) {
        const keys = Object.keys(JSON.parse(stored));
        if (keys.length) return keys;
      }
      return [...DEFAULT_DAY_TYPES];
    },
    // Day order drives the Program tab's row order, so reordering days is a
    // program change even when no exercise moved.
    saveDayTypes(days) {
      backend.setItem(KEYS.dayTypes, JSON.stringify(days));
      this.markProgramDirty();
    },
    addDayType(name) {
      const days = this.loadDayTypes();
      if (days.includes(name)) return days;
      days.push(name);
      this.saveDayTypes(days);
      const program = this.loadProgram();
      program[name] = program[name] || [];
      this.saveProgram(program);
      return days;
    },
    // Renaming carries the exercises AND the logged sessions across, so a day
    // you rename keeps its history rather than silently orphaning it.
    renameDayType(oldName, newName) {
      if (oldName === newName) return this.loadDayTypes();
      const days = this.loadDayTypes();
      const i = days.indexOf(oldName);
      if (i < 0 || days.includes(newName)) return days;
      days[i] = newName;
      this.saveDayTypes(days);

      const program = this.loadProgram();
      program[newName] = program[oldName] || [];
      delete program[oldName];
      this.saveProgram(program);

      this.saveSessions(this.loadSessions().map(s =>
        s.day === oldName ? { ...s, day: newName } : s));
      return days;
    },
    // Deleting drops the day and its exercise template, but keeps every logged
    // session — the history stays readable in charts and the sheet.
    deleteDayType(name) {
      const days = this.loadDayTypes().filter(d => d !== name);
      this.saveDayTypes(days);
      const program = this.loadProgram();
      delete program[name];
      this.saveProgram(program);
      return days;
    },
    moveDayType(name, delta) {
      const days = this.loadDayTypes();
      const i = days.indexOf(name);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= days.length) return days;
      [days[i], days[j]] = [days[j], days[i]];
      this.saveDayTypes(days);
      return days;
    },

    loadWorkoutStart() {
      return backend.getItem(KEYS.workoutStart) || DEFAULT_WORKOUT_START;
    },
    saveWorkoutStart(dateStr) {
      backend.setItem(KEYS.workoutStart, dateStr);
    },

    // --- Workout sessions (logged training) ---
    loadSessions() {
      const raw = backend.getItem(KEYS.sessions);
      const sessions = raw ? JSON.parse(raw) : [];
      return sessions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    },
    saveSessions(sessions) {
      backend.setItem(KEYS.sessions, JSON.stringify(sessions));
    },
    addSession(session) {
      const sessions = this.loadSessions();
      sessions.push(session);
      this.saveSessions(sessions);
      return this.loadSessions();
    },
    deleteSession(index) {
      const sessions = this.loadSessions();
      sessions.splice(index, 1);
      this.saveSessions(sessions);
      return this.loadSessions();
    },
    getSession(date, day) {
      return this.loadSessions().find(s => s.date === date && s.day === day);
    },
    // One session per date + day. Re-opening a day you already logged edits it
    // rather than starting a second one. Clearing every set deletes it.
    upsertSession(session) {
      const sessions = this.loadSessions();
      const i = sessions.findIndex(s => s.date === session.date && s.day === session.day);
      const empty = !session.exercises || session.exercises.length === 0;
      if (empty) {
        if (i >= 0) sessions.splice(i, 1);
      } else if (i >= 0) {
        sessions[i] = session;
      } else {
        sessions.push(session);
      }
      this.saveSessions(sessions);
      return this.loadSessions();
    },

    // --- Weekly plan ---
    // Keyed by date: { day, reason, note }. A date with no entry is a rest day.
    loadPlan() {
      const raw = backend.getItem(KEYS.plan);
      return raw ? JSON.parse(raw) : {};
    },
    savePlan(plan) {
      backend.setItem(KEYS.plan, JSON.stringify(plan));
      backend.setItem(KEYS.planDirty, '1');
    },
    // Merge into one date's entry. A patch with day: null clears the plan for
    // that date but keeps nothing else — an unplanned day has no miss reason.
    updatePlanDay(date, patch) {
      const plan = this.loadPlan();
      if (patch.day === null) delete plan[date];
      else plan[date] = { ...(plan[date] || {}), ...patch };
      this.savePlan(plan);
      return plan;
    },
    // Week start date -> { lockedAt, unlocks }. Unlocks are counted rather
    // than forgotten, so walking back a commitment stays visible.
    loadPlanLocks() {
      const raw = backend.getItem(KEYS.planLocks);
      return raw ? JSON.parse(raw) : {};
    },
    savePlanLocks(locks) {
      backend.setItem(KEYS.planLocks, JSON.stringify(locks));
      backend.setItem(KEYS.planDirty, '1');
    },
    setWeekLocked(weekStart, locked) {
      const locks = this.loadPlanLocks();
      const prev = locks[weekStart] || { lockedAt: null, unlocks: 0 };
      locks[weekStart] = locked
        ? { ...prev, lockedAt: new Date().toISOString() }
        : { ...prev, lockedAt: null, unlocks: prev.lockedAt ? prev.unlocks + 1 : prev.unlocks };
      this.savePlanLocks(locks);
      return locks;
    },
    loadPlanDirty() {
      return backend.getItem(KEYS.planDirty) === '1';
    },
    clearPlanDirty() {
      backend.setItem(KEYS.planDirty, '');
    },

    // --- Rest timer ---
    // Only the moment the rest ends, so closing the app mid-set and reopening
    // resumes the same countdown. Deliberately outside the export/import
    // backup: a half-finished rest is worth nothing on a new phone.
    loadRest() {
      const raw = backend.getItem(KEYS.rest);
      return raw ? JSON.parse(raw) : null;
    },
    saveRest(rest) {
      if (rest == null) backend.removeItem(KEYS.rest);
      else backend.setItem(KEYS.rest, JSON.stringify(rest));
    },

    // --- Google Sheet sync ---
    loadSyncSettings() {
      const raw = backend.getItem(KEYS.syncSettings);
      return { url: '', secret: '', ...(raw ? JSON.parse(raw) : {}) };
    },
    saveSyncSettings(settings) {
      backend.setItem(KEYS.syncSettings, JSON.stringify({
        url: String(settings.url || '').trim(),
        secret: String(settings.secret || '').trim(),
      }));
    },
    // The queue holds session *keys*, not payloads — so a session edited after
    // being queued syncs its latest state, not a stale snapshot.
    loadSyncQueue() {
      const raw = backend.getItem(KEYS.syncQueue);
      return raw ? JSON.parse(raw) : [];
    },
    saveSyncQueue(queue) {
      backend.setItem(KEYS.syncQueue, JSON.stringify(queue));
    },
    enqueueSync(key) {
      const queue = this.loadSyncQueue();
      if (!queue.includes(key)) {
        queue.push(key);
        this.saveSyncQueue(queue);
      }
      return queue;
    },
    dequeueSync(key) {
      const queue = this.loadSyncQueue().filter(k => k !== key);
      this.saveSyncQueue(queue);
      return queue;
    },
    // The program is small and has exactly one writer, so it syncs as a whole
    // tab rather than a keyed upsert. A boolean is enough to know it's stale — a
    // sentinel in the session queue would have to be special-cased where
    // sendSession splits keys on "|".
    markProgramDirty() {
      backend.setItem(KEYS.programDirty, '1');
    },
    loadProgramDirty() {
      return backend.getItem(KEYS.programDirty) === '1';
    },
    clearProgramDirty() {
      backend.setItem(KEYS.programDirty, '');
    },
    loadSyncedAt() {
      return backend.getItem(KEYS.syncedAt) || null;
    },
    saveSyncedAt(iso) {
      backend.setItem(KEYS.syncedAt, iso);
    },
    // The last sync failure, kept so it can be shown in Settings. There is no
    // console to read on a phone, so a swallowed error is an undiagnosable one.
    loadSyncError() {
      return backend.getItem(KEYS.syncError) || '';
    },
    saveSyncError(msg) {
      backend.setItem(KEYS.syncError, msg || '');
    },

    // Load a whole split + exercise list in one go. Deliberately narrower than
    // importJSON: it touches ONLY the program and the day list, never your
    // logged sessions, macros or targets. Handing someone a program should
    // never be able to wipe their history.
    importProgram(str) {
      let data;
      try {
        data = JSON.parse(str);
      } catch {
        return { ok: false, error: 'That is not valid program text — copy the whole thing, including the { and }.' };
      }
      if (!data || typeof data !== 'object' || !data.program || typeof data.program !== 'object') {
        return { ok: false, error: 'That text has no program in it — wrong thing pasted?' };
      }

      const days = Array.isArray(data.dayTypes) && data.dayTypes.length
        ? data.dayTypes
        : Object.keys(data.program);
      if (!days.length) return { ok: false, error: 'That program has no training days in it.' };

      // Reuse the id of any lift already in the program (matched by name), so
      // its logged history stays attached. A lift listed on two days shares
      // one id too, so its "last time" carries across the split.
      const ids = new Map();
      const key = name => String(name || '').trim().toLowerCase();
      const current = this.loadProgram();
      Object.values(current).forEach(list => (list || []).forEach(ex => {
        if (ex.id && !ids.has(key(ex.name))) ids.set(key(ex.name), ex.id);
      }));
      const withIds = {};
      for (const day of days) {
        withIds[day] = (data.program[day] || []).map(ex => {
          const id = ex.id || ids.get(key(ex.name)) || newExerciseId();
          ids.set(key(ex.name), id);
          return { ...ex, id };
        });
      }

      // seedProgram fills in default increments for anything still missing.
      this.saveProgram(seedProgram(withIds, days));
      this.saveDayTypes(days);
      return { ok: true, days: days.length };
    },

    // --- Backup ---
    exportJSON() {
      return JSON.stringify(
        {
          version: 3,
          exportedAt: new Date().toISOString(),
          program: this.loadProgram(),
          workoutStart: this.loadWorkoutStart(),
          dayTypes: this.loadDayTypes(),
          sessions: this.loadSessions(),
          plan: this.loadPlan(),
          planLocks: this.loadPlanLocks(),
          syncSettings: this.loadSyncSettings(),
        },
        null,
        2
      );
    },
    importJSON(str) {
      let data;
      try {
        data = JSON.parse(str);
      } catch {
        return { ok: false, error: 'That file is not valid JSON.' };
      }
      if (!data || typeof data !== 'object' || !data.program || typeof data.program !== 'object') {
        return { ok: false, error: 'That file has no training program in it — wrong file?' };
      }
      // Older backups also carry `targets` and `days` from when the app tracked
      // macros. Those are ignored rather than rejected, so an old file still
      // restores everything the app still uses.
      this.saveProgram(data.program);
      if (Array.isArray(data.sessions)) this.saveSessions(data.sessions);
      if (Array.isArray(data.dayTypes) && data.dayTypes.length) this.saveDayTypes(data.dayTypes);
      if (typeof data.workoutStart === 'string') this.saveWorkoutStart(data.workoutStart);
      if (data.plan && typeof data.plan === 'object') this.savePlan(data.plan);
      if (data.planLocks && typeof data.planLocks === 'object') this.savePlanLocks(data.planLocks);
      if (data.syncSettings && typeof data.syncSettings === 'object') {
        this.saveSyncSettings(data.syncSettings);
      }
      return { ok: true };
    },
  };
}
