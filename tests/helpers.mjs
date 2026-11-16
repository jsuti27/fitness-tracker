// Shared test fixtures. Not a test file itself (no ".test." in the name), so
// `node --test` doesn't try to run it.

import { createStorage } from '../js/storage.js';

// Stands in for the phone's localStorage. storage.js takes its backend as an
// argument, so the real persistence code runs here against a plain Map.
export function fakeBackend(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}

export const freshStore = initial => createStorage(fakeBackend(initial));

// set(20, 10) -> { weight: 20, reps: 10 }
export const set = (weight, reps) => ({ weight, reps });

// One logged session with a single exercise — the shape the app saves.
// session('2026-11-02', 'Push', 'Incline press', [[20, 10], [20, 9]])
export function session(date, day, name, sets, extra = {}) {
  return {
    date,
    day,
    week: 1,
    exercises: [{ exerciseId: extra.id, name, note: extra.note || '', sets: sets.map(([w, r]) => set(w, r)) }],
  };
}

// A run of sessions for one lift, a week apart, from a list of set lists.
export function weekly(startDate, day, name, sessionsSets, id) {
  const [y, m, d] = startDate.split('-').map(Number);
  return sessionsSets.map((sets, i) => {
    const date = new Date(Date.UTC(y, m - 1, d + i * 7)).toISOString().slice(0, 10);
    return session(date, day, name, sets, { id });
  });
}
