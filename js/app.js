import { createStorage } from './storage.js';

import { lastEntriesFor, suggestion, describeGap } from './progression.js';
import { createRestTimer, restFor, formatRest } from './rest-timer.js';
import { createSync } from './sync.js';
import { createProgramScreen } from './program-screen.js';
import { createPlanScreen } from './plan-screen.js';
import { stallFor, liftHistory } from './stalls.js';
import { weeklyMuscleSets, weekOf, TARGET } from './muscles.js';
import { visibleExercises } from './alternates.js';
import { attachChartTip } from './chart-tip.js';
import {
  todayISO, formatDate, shortDate, daysBetween, addDays,
  programWeek, sessionSetCount, exerciseProgression, bestSet, weeklyVolume,
  updateNotice,
} from './calculations.js';
import { lineChartSVG, groupedBarChartSVG, progressionChartSVG } from './charts.js';
import { $, setText, flash, chartColors, dayColors, escapeHtml, escapeAttr, cssEscape } from './dom.js';

// Read before anything renders: the first render seeds a default program, so
// afterwards a brand-new install and a long-standing one look the same.
const hadDataAtLaunch = localStorage.getItem('ht.program') !== null;

const store = createStorage(localStorage);
const sync = createSync({ store });
// The date being logged. Defaults to today but is editable, so a session you
// forgot to log lands on the day you actually trained. Recomputed from the
// picker at save time rather than captured once at launch — leaving the app
// open overnight used to file the next morning's session under yesterday.
let sessionDate = todayISO();

const num = el => (el.value === '' ? null : Number(el.value));

let selectedDay = 'Push';

// Which alternates you swapped in by hand, as "date|day|exerciseId". Kept only
// while the app is open: once a set is logged the log itself says which of the
// pair you did, so there is nothing worth remembering past that.
const swappedIn = new Set();
const swapKey = id => `${sessionDate}|${selectedDay}|${id}`;

// The Program screen owns its own day selection; it tells us when the template
// changed so the Train screen can re-render against it.
const programScreen = createProgramScreen({
  store,
  onProgramChange: () => {
    if ($('train').classList.contains('active')) renderTrain();
    // The program is dirty now. Without this the sheet only catches up the next
    // time a session is saved, so a deleted day could sit stale for days.
    flushProgramSoon();
  },
});

// The plan only stores intent; whether you went is read off logged sessions,
// so the screen just re-renders and the sheet gets the change.
const planScreen = createPlanScreen({ store, onPlanChange: () => flushProgramSoon() });

// ============================================================ TRAIN
function renderTrain() {
  const start = store.loadWorkoutStart();
  $('session-date').value = sessionDate;
  setText('train-week', `Week ${programWeek(start, sessionDate)}`);
  setText('today-date', sessionDate === todayISO() ? 'today' : formatDate(sessionDate));

  // The day buttons come from the stored split, so Push/Pull/Legs and
  // Upper/Lower are both just data.
  const days = store.loadDayTypes();
  if (!days.includes(selectedDay)) selectedDay = days[0];

  // Column count is left to CSS auto-fit — hardcoding it here orphaned the 4th
  // day on its own row once the split became user-editable.
  const colors = dayColors(days);
  $('day-picker').innerHTML = days.map((d, i) =>
    `<button type="button" class="day-btn${d === selectedDay ? ' active' : ''}" style="--day-accent:${colors[i]}" data-day="${escapeAttr(d)}">${escapeHtml(d)}</button>`
  ).join('');

  renderSessionForm();
  renderStalls();
  renderVolumeChart();
  renderProgressionPicker();
  renderRecentSessions();
}

// The whole day on one screen. Weight boxes open pre-filled with what the
// progression rule suggests, so most sets need one tap on the reps box.
function renderSessionForm() {
  const exercises = store.loadProgram()[selectedDay] || [];
  const sessions = store.loadSessions();
  const saved = store.getSession(sessionDate, selectedDay);

  if (exercises.length === 0) {
    $('session-form').innerHTML =
      `<div class="empty">No ${selectedDay} exercises yet. Add them on the Program tab.</div>`;
    return;
  }

  // For alternating pairs (Push A / Push B) only the one that's due is listed.
  // Everything else comes back exactly as it is in the program.
  const visible = visibleExercises(exercises, sessions, saved, sessionDate, id => swappedIn.has(swapKey(id)));

  $('session-form').innerHTML = visible.map(({ ex, partner, canSwap }) => {
    // Two entries: the last one to suggest from, and the one before it so
    // rep-only progress at the same weight can be told apart from a stall.
    const history = lastEntriesFor(sessions, ex.id, ex.name, 2);
    let sug = suggestion(history.at(-1) || null, ex, history.length > 1 ? history.at(-2) : null);

    // Judged on history before the day being logged, so typing today's sets
    // doesn't flip the badge mid-workout.
    const stall = stallFor(sessions.filter(s => s.date < sessionDate), ex);
    // A lift stuck for 3+ sessions despite earning the jump shouldn't be held
    // back again by a one-session rep wobble — that's how it got stuck. The
    // stall verdict wins over "fading", so the box and the tip agree.
    if (stall && stall.kind === 'earned' && sug.verdict === 'fading') {
      sug = { ...sug, verdict: 'up', weight: stall.target, repsDelta: null };
    }
    const logged = saved && (saved.exercises || [])
      .find(e => e.exerciseId === ex.id || e.name === ex.name);

    // "fading" earns a reason next to it — a down arrow with no explanation is
    // the kind of thing you argue with instead of acting on.
    const fade = sug.repsDelta == null ? ''
      : ` <span class="fade-why">${Math.abs(sug.repsDelta)} rep${Math.abs(sug.repsDelta) === 1 ? '' : 's'} down on the same weight</span>`;

    const badge = sug.verdict === 'up' ? '<span class="badge-up">↑ go up</span>'
      : sug.verdict === 'fading' ? `<span class="badge-fading">↓ fading</span>${fade}`
      : sug.verdict === 'building' ? '<span class="badge-building">↗ building</span>'
      : sug.verdict === 'hold' ? '<span class="badge-hold">= hold</span>' : '';

    // With exercises repeating across the split, "when" matters as much as
    // "what" — the same lift can turn up two or seven days apart.
    const when = sug.date
      ? `<span class="last-when">${escapeHtml(
          [sug.day && sug.day !== selectedDay ? sug.day : '', describeGap(sug.date, sessionDate)]
            .filter(Boolean).join(' · '))}</span>`
      : '';

    const lastLine = sug.lastText
      ? `<div class="last-line">last: ${escapeHtml(sug.lastText)} ${badge}${when}</div>`
      : '<div class="last-line subtle">first time — pick a weight</div>';

    const lastNote = sug.note
      ? `<div class="last-note">📝 ${escapeHtml(sug.note)}</div>` : '';

    const stallLine = stall
      ? `<div class="stall-line"><span class="badge-stall">⛔ stalled · ${stall.sinceBest}</span> ${escapeHtml(stall.tip)}</div>`
      : '';

    const rows = Array.from({ length: ex.targetSets }, (_, si) => {
      const set = logged && logged.sets ? logged.sets[si] : null;
      // A prefilled weight is a hint, not an entry — styled lighter until touched.
      const hasLoggedWeight = set && set.weight != null;
      const weightVal = hasLoggedWeight ? set.weight : (sug.weight ?? '');
      const repsVal = set && set.reps != null ? set.reps : '';
      return `
      <div class="set-row">
        <span class="set-no">${si + 1}</span>
        <input type="number" step="0.5" inputmode="decimal" placeholder="kg" value="${weightVal}"
               class="${!hasLoggedWeight && sug.weight != null ? 'suggested' : ''}"
               data-ex-id="${escapeAttr(ex.id)}" data-set="${si}" data-field="weight" />
        <input type="number" inputmode="numeric" placeholder="reps" value="${repsVal}"
               data-ex-id="${escapeAttr(ex.id)}" data-set="${si}" data-field="reps" />
      </div>`;
    }).join('');

    // Says the other one exists — otherwise a lift quietly missing from the
    // day looks like a bug. No swap link when both are already on screen.
    const altLine = partner
      ? `<div class="alt-line">⇄ alternates with ${escapeHtml(partner.name)}${canSwap
          ? ` · <button type="button" class="alt-swap" data-show="${escapeAttr(partner.id)}" data-hide="${escapeAttr(ex.id)}">swap</button>`
          : ''}</div>`
      : '';

    const note = (logged && logged.note) || '';
    return `
      <div class="exercise" data-ex-id="${escapeAttr(ex.id)}">
        <div class="exercise-head">
          <span class="exercise-name">${escapeHtml(ex.name)}</span>
          <span class="exercise-target">${ex.targetSets} × ${escapeHtml(ex.repRange)}</span>
        </div>
        ${altLine}
        ${lastLine}
        ${stallLine}
        ${lastNote}
        <div class="set-row set-head"><span class="set-no">#</span><span>Weight</span><span>Reps</span></div>
        ${rows}
        <button type="button" class="note-toggle ghost" data-ex-id="${escapeAttr(ex.id)}">
          ${note ? '📝 note' : '＋ note'}
        </button>
        <textarea class="ex-note ${note ? '' : 'hidden'}" rows="2" placeholder="how did it feel?"
                  data-ex-id="${escapeAttr(ex.id)}" data-field="note">${escapeHtml(note)}</textarea>
      </div>`;
  }).join('');
}

// Autosave: everything typed into the form is written straight to storage, so
// there is no button to forget and nothing to lose if the app is backgrounded.
let saveTimer = null;
function scheduleSave() {
  setText('session-status', 'Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; saveSessionFromForm(); }, 400);
}

// Anything typed in the last moment is written now rather than in 400ms. Used
// before the form is rebuilt, which would otherwise throw those keystrokes away.
function saveNowIfPending() {
  if (saveTimer == null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveSessionFromForm();
}

function saveSessionFromForm() {
  const exercises = store.loadProgram()[selectedDay] || [];
  const result = [];

  for (const ex of exercises) {
    const sets = [];
    for (let si = 0; si < ex.targetSets; si++) {
      const w = document.querySelector(`[data-ex-id="${cssEscape(ex.id)}"][data-set="${si}"][data-field="weight"]`);
      const r = document.querySelector(`[data-ex-id="${cssEscape(ex.id)}"][data-set="${si}"][data-field="reps"]`);
      if (!w || !r) continue;
      const weight = w.value === '' ? null : Number(w.value);
      const reps = r.value === '' ? null : Number(r.value);
      // A prefilled weight with no reps is a suggestion nobody acted on yet.
      if (reps == null && w.classList.contains('suggested')) continue;
      if (weight != null || reps != null) sets.push({ weight, reps });
    }
    const noteEl = document.querySelector(`textarea[data-ex-id="${cssEscape(ex.id)}"]`);
    const note = noteEl ? noteEl.value.trim() : '';
    if (sets.length || note) {
      result.push({ exerciseId: ex.id, name: ex.name, note, sets });
    }
  }

  store.upsertSession({
    date: sessionDate,
    day: selectedDay,
    week: programWeek(store.loadWorkoutStart(), sessionDate),
    exercises: result,
  });

  if (result.length) {
    sync.enqueue(sessionDate, selectedDay);
    flushSync();
  }
  setText('session-status', result.length ? 'Saved ✓' : '');
  renderStalls();
  renderVolumeChart();
  renderRecentSessions();
}

function wireSessionForm() {
  const form = $('session-form');

  form.addEventListener('input', e => {
    const el = e.target;
    if (!el.matches('input, textarea')) return;
    // Once touched, a suggested weight becomes a real entry.
    el.classList.remove('suggested');
    scheduleSave();

    // A rep count is the one entry that means "that set is done" — weights get
    // typed before a set and notes after it, so neither marks the boundary.
    // Debounced because "12" arrives as "1" then "12", and restarting the rest
    // on the first keystroke would cost you the seconds spent typing.
    if (el.dataset.field === 'reps' && el.value !== '') startRestSoon(el.dataset.exId);
  });

  form.addEventListener('click', e => {
    const swap = e.target.closest('.alt-swap');
    if (swap) {
      saveNowIfPending();
      swappedIn.delete(swapKey(swap.dataset.hide));
      swappedIn.add(swapKey(swap.dataset.show));
      renderSessionForm();
      return;
    }

    const btn = e.target.closest('.note-toggle');
    if (!btn) return;
    const ta = form.querySelector(`textarea[data-ex-id="${cssEscape(btn.dataset.exId)}"]`);
    if (ta) {
      ta.classList.toggle('hidden');
      if (!ta.classList.contains('hidden')) ta.focus();
    }
  });
}

// ============================================================ REST TIMER

// A short two-tone chime. Built on demand rather than at load, because a phone
// browser won't let audio exist before the page has been touched — and by the
// time a rest starts, you have definitely touched it.
function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.18].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i ? 880 : 660;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.18);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* a silent timer still counts down */ }
}

const restTimer = createRestTimer({
  load: () => store.loadRest(),
  save: rest => store.saveRest(rest),
  onTick: (left, label) => {
    $('rest-bar').hidden = false;
    setText('rest-clock', formatRest(left));
    setText('rest-for', label);
    // Under 10 seconds the bar changes colour — at the gym it's in peripheral
    // vision, and a colour change registers where a digit doesn't.
    $('rest-bar').classList.toggle('ending', left <= 10);
  },
  onDone: () => {
    $('rest-bar').hidden = true;
    $('rest-bar').classList.remove('ending');
    beep();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  },
});

let restStartTimer = null;
function startRestSoon(exId) {
  clearTimeout(restStartTimer);
  restStartTimer = setTimeout(() => {
    const ex = (store.loadProgram()[selectedDay] || []).find(e => e.id === exId);
    if (ex) restTimer.start(restFor(ex), ex.name);
  }, 700);
}

function wireRestBar() {
  $('rest-skip').addEventListener('click', () => {
    restTimer.cancel();
    $('rest-bar').hidden = true;
    $('rest-bar').classList.remove('ending');
  });
  // Resumes a rest that was running when the app was last closed.
  restTimer.resume();
}

// One colour per day type, cycling if the split has more days than colours.

// Every lift in the current program that hasn't set a new best in its last 3
// sessions, longest-stuck first, each with the one next step that fits it.
function renderStalls() {
  const program = store.loadProgram();
  const sessions = store.loadSessions();
  const seen = new Set();
  const stalls = [];
  store.loadDayTypes().forEach(day => (program[day] || []).forEach(ex => {
    if (seen.has(ex.id)) return;
    seen.add(ex.id);
    const st = stallFor(sessions, ex);
    if (st) stalls.push({ ex, st });
  }));
  stalls.sort((a, b) => b.st.sinceBest - a.st.sinceBest);

  $('stalls').innerHTML = stalls.length
    ? stalls.map(({ ex, st }) => `
      <div class="stall-item">
        <div class="stall-head">
          <span class="exercise-name">${escapeHtml(ex.name)}</span>
          <span class="badge-stall">${st.sinceBest} sessions</span>
        </div>
        <div class="session-meta">Last new best ${formatDate(st.bestDate)}</div>
        <div class="stall-tip">💡 ${escapeHtml(st.tip)}</div>
      </div>`).join('')
    : '<div class="empty">No stalled lifts 🎉 Everything set a new best recently.</div>';
}

// Hard sets per muscle for one week, against the 10-20 growth zone. Replaces
// the kg-per-day bars: kilograms say nothing about balance (a heavy leg press
// dwarfs a whole week of lateral raises), sets per muscle show the gaps.
let muscleWeek = 0;
function renderVolumeChart() {
  const start = weekOf(todayISO(), muscleWeek);
  const rows = weeklyMuscleSets(store.loadSessions(), start);
  const scaleMax = Math.max(TARGET.high + 4, ...rows.map(r => r.sets));
  const pct = v => `${(v / scaleMax) * 100}%`;

  setText('ms-week', muscleWeek === 0 ? 'This week'
    : `${shortDate(start)} – ${shortDate(addDays(start, 6))}`);
  $('ms-next').disabled = muscleWeek >= 0;

  $('muscle-sets').innerHTML = `
    <div class="ms-rows" style="--zone-l:${pct(TARGET.low)};--zone-w:${pct(TARGET.high - TARGET.low)}">
      ${rows.map(r => {
        const cls = r.sets === 0 ? 'none' : r.sets < TARGET.low ? 'under' : r.sets > TARGET.high ? 'over' : 'ok';
        const from = r.from.map(f => `${f.name} ${f.sets}`).join(' · ');
        return `
        <button type="button" class="ms-row" data-detail="${escapeAttr(`${r.muscle}: ${r.sets} sets${from ? ` — ${from}` : ''}`)}">
          <span class="ms-name">${escapeHtml(r.muscle)}</span>
          <span class="ms-track"><span class="ms-zone"></span><span class="ms-bar ${cls}" style="width:${pct(r.sets)}"></span></span>
          <span class="ms-val">${r.sets || '–'}</span>
        </button>`;
      }).join('')}
    </div>`;
  setText('ms-detail', 'Tap a muscle to see which exercises counted.');
}

// Unique by name — an exercise repeated across days is one line on the chart.
// The id rides along so a renamed lift can still find its own history.
function allExercises() {
  const program = store.loadProgram();
  const list = [];
  store.loadDayTypes().forEach(day => (program[day] || []).forEach(ex => {
    if (!list.some(e => e.name === ex.name)) list.push({ id: ex.id, name: ex.name });
  }));
  return list;
}

function renderProgressionPicker() {
  const sel = $('prog-select');
  const list = allExercises();
  const current = list.some(e => e.name === sel.value) ? sel.value : (list[0] || {}).name;

  sel.innerHTML = list.map(e =>
    `<option value="${escapeAttr(e.name)}" data-id="${escapeAttr(e.id || '')}"${e.name === current ? ' selected' : ''}>${escapeHtml(e.name)}</option>`
  ).join('');
  sel.onchange = renderProgressionChart;
  renderProgressionChart();
}

function renderProgressionChart() {
  const sel = $('prog-select');
  const name = sel.value;
  const id = sel.selectedOptions[0] ? sel.selectedOptions[0].dataset.id : '';
  const sessions = store.loadSessions();
  const prog = exerciseProgression(sessions, name, id || null);
  const C = chartColors();

  // Strength curve: estimated max from each session's best set, the same
  // number the stall check uses, with every new best marked.
  let top = 0;
  const strength = liftHistory(sessions, { id: id || null, name }).map(h => {
    const best = h.sets.reduce((a, s) => (!a || s.weight * (1 + s.reps / 30) > a.weight * (1 + a.reps / 30) ? s : a), null);
    const pr = h.best > top + 1e-6;
    if (pr) top = h.best;
    return {
      label: shortDate(h.date),
      value: Math.round(h.best * 10) / 10,
      pr,
      tip: `${shortDate(h.date)} · best ${best.weight}kg × ${best.reps} → est. max ${(Math.round(h.best * 10) / 10)}kg${pr ? ' · new best' : ''}`,
    };
  });

  // Work done — every set's weight x reps, per session. Top weight on its own
  // draws a flat line for as long as a lift sits at one load, which is exactly
  // when you need to know whether it's still moving. This number rises if you
  // add weight or add reps, so a stall shows up as a stall and nothing else.
  $('chart-prog').innerHTML = progressionChartSVG(strength, { color: C.training, textColor: C.text, suffix: 'kg' });
  attachChartTip($('chart-prog'));

  if (prog.length === 0) {
    $('prog-history').innerHTML = `<div class="empty">No history for this lift yet.</div>`;
    return;
  }
  $('prog-history').innerHTML = prog.slice().reverse().map(p => `
    <div class="prog-row">
      <span>${formatDate(p.date)}</span>
      <span><b>${p.best.weight}kg × ${p.best.reps}</b> · ${p.totalReps} reps · <b class="prog-work">${p.volume}kg</b></span>
    </div>`).join('');
}

function renderRecentSessions() {
  const sessions = store.loadSessions().slice().reverse();
  if (sessions.length === 0) {
    $('recent-sessions').innerHTML = `<div class="empty">No sessions logged yet. Pick a day above to start.</div>`;
    return;
  }
  const total = sessions.length;
  $('recent-sessions').innerHTML = sessions.slice(0, 12).map((s, i) => {
    const realIndex = total - 1 - i;
    const topLine = (s.exercises || []).map(e => {
      const b = bestSet(e.sets);
      return b ? `${e.name.split(' ')[0]} ${b.weight}×${b.reps}` : e.name;
    }).slice(0, 3).join(' · ');
    return `
      <div class="session-item">
        <div>
          <div class="session-day">${s.day} <span class="muted small">· Week ${s.week ?? '—'}</span></div>
          <div class="session-meta">${formatDate(s.date)} · ${sessionSetCount(s)} sets</div>
          <div class="session-meta">${topLine}</div>
        </div>
        <button class="session-del" data-index="${realIndex}" title="Delete">🗑</button>
      </div>`;
  }).join('');

  $('recent-sessions').querySelectorAll('.session-del').forEach(btn => {
    btn.addEventListener('click', () => {
      if (confirm('Delete this session?')) {
        const gone = store.loadSessions()[Number(btn.dataset.index)];
        store.deleteSession(Number(btn.dataset.index));
        // Queue it so the sheet clears its rows too, rather than drifting.
        if (gone) { sync.enqueue(gone.date, gone.day); flushSync(); }
        renderSessionForm();
        renderVolumeChart();
        renderProgressionChart();
        renderRecentSessions();
      }
    });
  });
}

function wireTrain() {
  $('ms-prev').addEventListener('click', () => { muscleWeek -= 1; renderVolumeChart(); });
  $('ms-next').addEventListener('click', () => { if (muscleWeek < 0) { muscleWeek += 1; renderVolumeChart(); } });
  $('muscle-sets').addEventListener('click', e => {
    const row = e.target.closest('.ms-row');
    if (row) setText('ms-detail', row.dataset.detail);
  });

  // Delegated, because the day buttons are rebuilt whenever the split changes.
  $('day-picker').addEventListener('click', e => {
    const btn = e.target.closest('.day-btn');
    if (!btn) return;
    selectedDay = btn.dataset.day;
    renderTrain();
  });
  // Logging a session you forgot, or one from yesterday evening.
  $('session-date').addEventListener('change', e => {
    sessionDate = e.target.value || todayISO();
    renderTrain();
  });
  wireSessionForm();
}

// ============================================================ SETTINGS
function renderSettings() {
  renderSyncState();
}

function renderSyncState() {
  const s = store.loadSyncSettings();
  $('sync-url').value = s.url;
  $('sync-secret').value = s.secret;

  const queued = store.loadSyncQueue().length;
  const at = store.loadSyncedAt();
  if (!s.url) {
    setText('sync-state', 'Not set up — your data stays on this phone only.');
  } else {
    const when = at ? new Date(at).toLocaleString() : 'never';
    setText('sync-state', `Last synced: ${when}${queued ? ` · ${queued} waiting` : ''}`);
  }

  // Show why the last attempt failed. Without this a failure on a phone is
  // undiagnosable — there is no console to open.
  const err = store.loadSyncError();
  const box = $('sync-error');
  box.textContent = err ? `Last error: ${err}` : '';
  box.classList.toggle('hidden', !err);
}

// Program edits commit field by field, so a burst of them shouldn't be a burst
// of requests. Coalesce into one send once the editing stops. The dirty flag is
// persisted, so a dropped or failed send just goes again on the next flush.
let programFlushTimer = null;
function flushProgramSoon() {
  clearTimeout(programFlushTimer);
  programFlushTimer = setTimeout(async () => {
    const { sent, failed } = await sync.flush();
    if (sent || failed) renderSyncState();
  }, 800);
}

// Fire-and-forget: a failed send just leaves the session queued for next time.
async function flushSync() {
  const { sent, failed } = await sync.flush();
  if (sent || failed) renderSyncState();
  if (failed) setText('session-status', 'Saved · will sync when online');
  else if (sent) setText('session-status', 'Saved · synced ✓');
}

function wireSettings() {
  $('sync-form').addEventListener('submit', async e => {
    e.preventDefault();
    store.saveSyncSettings({ url: $('sync-url').value, secret: $('sync-secret').value });
    flash('sync-note', 'Sync settings saved ✓');
    renderSyncState();
    await flushSync();
  });

  $('sync-now').addEventListener('click', async () => {
    const s = store.loadSyncSettings();
    if (!s.url) { flash('sync-note', 'Add the web app URL first.', true); return; }

    // Nothing logged yet is the common case on a fresh install. Saying
    // "0 sessions synced ✓" there reads like a success and hides the real
    // reason nothing reached the sheet.
    const sessions = store.loadSessions();
    if (sessions.length === 0) {
      flash('sync-note', 'Nothing to sync yet — log a session on the Train tab first.', true);
      return;
    }

    // Re-queue everything so "Sync now" rebuilds the sheet from scratch.
    sessions.forEach(sess => sync.enqueue(sess.date, sess.day));
    flash('sync-note', 'Syncing…');
    const { sent, failed } = await sync.flush();
    renderSyncState();
    flash('sync-note', failed
      ? `${sent} sent, ${failed} failed — check the URL and secret.`
      : `${sent} session${sent === 1 ? '' : 's'} synced ✓`, failed > 0);
  });

  // "Failed to fetch" is all a browser will say when a request is blocked, and
  // a phone has no console to dig further. This runs a handful of small checks
  // and prints each result on screen, so the step that breaks is visible.
  // Nothing here writes to the sheet: the sends carry an empty list of sets.
  $('sync-test').addEventListener('click', async () => {
    const s = store.loadSyncSettings();
    const box = $('sync-diag');
    const lines = [];
    const show = line => {
      lines.push(line);
      box.textContent = lines.join('\n');
      box.classList.remove('hidden');
    };

    show(`App: ${$('app-version').textContent.trim()} · online: ${navigator.onLine ? 'yes' : 'NO'}`);
    if (!s.url) { show('No URL saved — paste it above and tap Save first.'); return; }
    // Show the ends of the URL rather than all of it — enough to spot a wrong
    // or truncated link without filling the screen.
    show(`URL: ${s.url.slice(0, 38)}…${s.url.slice(-10)} (${s.url.length} chars)`);
    show(`Secret: ${s.secret.length} characters`);

    // One check: time it, and report either the reply or the exact error.
    const check = async (label, url, init) => {
      const started = Date.now();
      try {
        const res = await fetch(url, init);
        // An opaque (no-cors) reply can't be read — reaching it is the result.
        const body = res.type === 'opaque' ? '(reached; reply hidden)' : (await res.text()).trim().slice(0, 70);
        show(`${label}: OK ${res.status} in ${Date.now() - started}ms → ${body}`);
      } catch (err) {
        show(`${label}: FAILED after ${Date.now() - started}ms → ${err.name}: ${err.message}`);
      }
    };
    const post = secret => ({
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, rows: [] }),
    });

    show('Testing…');
    // 1. Can the app reach Google at all? (no-cors: doesn't need permission to read)
    await check('1 Internet', 'https://www.google.com/generate_204', { mode: 'no-cors' });
    // 2. Can it read from the script? Same as opening the URL in a browser.
    await check('2 Read script', s.url, { method: 'GET' });
    // 3. Can a send reach the script, ignoring whether the reply is readable?
    await check('3 Send (blind)', s.url, { ...post('connection-test'), mode: 'no-cors' });
    // 4. A real sync's shape with your secret — what Sync now does.
    await check('4 Send (real)', s.url, post(s.secret));
    show('Done. Screenshot this and send it over.');
  });

  $('export-btn').addEventListener('click', () => {
    const blob = new Blob([store.exportJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gym-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flash('backup-note', 'Exported ✓');
  });

  $('import-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const result = store.importJSON(text);
    if (result.ok) {
      flash('backup-note', 'Imported ✓');
      renderSettings();     } else {
      flash('backup-note', result.error, true);
    }
    e.target.value = '';
  });

  $('reset-btn').addEventListener('click', () => {
    if (confirm('Erase ALL data — macro logs, targets, and workouts? This cannot be undone.')) {
      const theme = localStorage.getItem('ht.theme');
      // Kept for the same reason as the theme: it describes the app, not your
      // training. Wiping it would also hide the next "Updated" message.
      const version = localStorage.getItem(VERSION_KEY);
      localStorage.clear();
      if (theme) localStorage.setItem('ht.theme', theme);
      if (version) localStorage.setItem(VERSION_KEY, version);
      flash('reset-note', 'All data erased.', true);
      renderSettings();     }
  });
}

// ============================================================ THEME
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('ht.theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0d0f12' : '#12c16b');
  document.querySelectorAll('.theme-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.theme === theme));
}

function wireTheme() {
  applyTheme(localStorage.getItem('ht.theme') || 'dark');
  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.theme);
            if ($('prog-select').options.length) renderProgressionChart();
    });
  });
}

// ============================================================ UPDATES
// The service worker fetches new code whenever there's a connection, so an
// update just arrives on the next open. This is the only sign that it did.
// Lives outside the backup file — it's about this install, not your data.
const VERSION_KEY = 'ht.lastVersion';

function announceUpdate() {
  const current = $('app-version').textContent.trim();
  // Installs from before this feature have no stored version but do have a
  // program — those are updating too, and should hear about it this once.
  const previous = localStorage.getItem(VERSION_KEY) || (hadDataAtLaunch ? 'earlier' : null);
  const label = updateNotice(previous, current);
  localStorage.setItem(VERSION_KEY, current);
  if (!label) return;

  const toast = $('update-toast');
  toast.textContent = `Updated to ${label} ✓`;
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 4000);
}

// ============================================================ SHARED
function wireNav() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
      tab.classList.add('active');
      $(tab.dataset.screen).classList.add('active');
      setText('screen-title', tab.dataset.title);
      if (tab.dataset.screen === 'train') renderTrain();
      if (tab.dataset.screen === 'plan') planScreen.render();
      if (tab.dataset.screen === 'program') programScreen.render();
      if (tab.dataset.screen === 'settings') renderSettings();
    });
  });
}

// ============================================================ INIT
wireTheme();
wireTrain();
wireRestBar();
programScreen.wire();
planScreen.wire();
wireSettings();
wireNav();
// Train is the screen the app opens on, so it has to render itself at start —
// nothing else triggers it now the macros tab is gone.
renderTrain();
announceUpdate();

// Push anything logged while offline as soon as we can.
flushSync();
window.addEventListener('online', flushSync);

// PWA: register the service worker and ask Android to keep our data.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () =>
    navigator.serviceWorker.register('service-worker.js').catch(() => {}));
}
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist();
}
