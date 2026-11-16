// Alternating exercises — "Push A / Push B". Pure logic: no DOM, no storage.
//
// Two exercises on the same day can be linked as alternates. The Train tab
// then shows only the one that's due, so a Push day lists incline DB press one
// session and machine chest press the next, without you maintaining two
// separate day types.
//
// The link is one optional field on each exercise: `alternateWith`, holding
// the other's id. Both sides carry it. Each lift keeps its own history,
// suggestions and stall check — nothing about logging changes, only which of
// the two is on screen.

import { lastEntryFor } from './progression.js';

// The exercise `ex` alternates with on this day, or null.
//
// Only a link that points both ways counts. A one-sided or dangling link (the
// partner was deleted, or a pasted program had half a pair) is treated as no
// link at all: the worst a bad link may do is show both lifts, never hide one.
export function pairFor(exercises, ex) {
  if (!ex || !ex.alternateWith || ex.alternateWith === ex.id) return null;
  const partner = (exercises || []).find(e => e.id === ex.alternateWith);
  return partner && partner.alternateWith === ex.id ? partner : null;
}

// Which of the pair is due on `date`: whichever was done less recently before
// it. A lift never done is the most overdue of all. On a dead tie (neither
// done yet) it's `first` — pass them in program order.
//
// Only sessions BEFORE the date count, so logging a forgotten session late
// shows what was due back then, not what's due now.
export function dueOf(sessions, first, second, date) {
  const earlier = (sessions || []).filter(s => s.date < date);
  const a = lastEntryFor(earlier, first.id, first.name);
  const b = lastEntryFor(earlier, second.id, second.name);
  if (!a) return first;
  if (!b) return second;
  return b.date < a.date ? second : first;
}

// Has anything been entered for this exercise in the session being logged?
function isLogged(saved, ex) {
  const entry = saved && (saved.exercises || [])
    .find(e => (ex.id && e.exerciseId === ex.id) || e.name === ex.name);
  return !!entry && ((entry.sets || []).length > 0 || !!entry.note);
}

// What the Train tab lists for one day: [{ ex, partner, canSwap }] in program
// order. `partner` is the hidden-or-shown alternate (null for ordinary lifts);
// `canSwap` is true when the partner is off screen and can be swapped in.
//
// `isPreferred(id)` says whether the user tapped "swap" to bring that exercise
// on screen. Pass false when nobody has swapped anything.
//
// For each pair, in order of priority:
//   1. A lift with something logged in this session is ALWAYS shown. The
//      session autosaves from what is on screen, so hiding a logged lift
//      would delete its sets.
//   2. If exactly one of the pair is logged, that one is "the pick" — reopen
//      a finished session and you see what you did, not what was due.
//   3. Otherwise the pick is whichever is due.
//   4. Swapping to one of them overrides all of that: it becomes the pick.
//      (Rule 1 still holds, so swapping away from a logged lift shows both.)
export function visibleExercises(exercises, sessions, saved, date, isPreferred) {
  const list = exercises || [];
  const preferred = typeof isPreferred === 'function' ? isPreferred : () => false;

  const shown = new Map();
  for (const ex of list) {
    if (shown.has(ex.id)) continue;
    const partner = pairFor(list, ex);
    if (!partner) { shown.set(ex.id, true); continue; }

    // `ex` is the first of the pair in program order — the loop reaches it first.
    const exLogged = isLogged(saved, ex);
    const partnerLogged = isLogged(saved, partner);
    let pick = exLogged !== partnerLogged
      ? (exLogged ? ex : partner)
      : dueOf(sessions, ex, partner, date);
    if (preferred(ex.id) !== preferred(partner.id)) pick = preferred(ex.id) ? ex : partner;

    shown.set(ex.id, pick === ex || exLogged);
    shown.set(partner.id, pick === partner || partnerLogged);
  }

  return list.filter(ex => shown.get(ex.id)).map(ex => {
    const partner = pairFor(list, ex);
    return { ex, partner, canSwap: !!partner && !shown.get(partner.id) };
  });
}
