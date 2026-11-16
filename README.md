# Gym Log

A phone-first gym tracker for a **Push / Pull / Legs** program (or any split you set up). Log each set, and the app applies your coach's progression rule to suggest next session's weight, flags lifts that have stalled, and keeps you honest about the gym days you committed to.

It is a PWA: it installs to your home screen, runs full-screen and works offline. All data lives on your phone. No account, no backend, nothing to `npm install`. Optionally, sessions sync to a Google Sheet in your own Drive.

---

## Tabs

| Tab | What it does |
|---|---|
| **Train** | Pick a day and log it: the whole session on one screen, weight boxes pre-filled with what the progression rule calls for, a rest timer that starts when you enter reps. Below that: stalled lifts, sets per muscle, a strength chart per lift and recent sessions. Autosaves as you type. |
| **Plan** | Commit to the week's gym days, lock the week in, and see how it actually went. Stat tiles, a 26-week heatmap, your streak and why you missed days. |
| **Program** | Your exercise list and split, editable: sets, rep range, weight increment, rest time, alternating pairs. Paste in a whole program. Program start date. |
| **Settings** | Light/dark theme, Google Sheet sync, export/import a backup file, erase all data. The app version is at the bottom. |

---

## Train

### The progression rule

Straight from the coach's program notes:

> If all sets do not meet the range, stay with this weight next week. If you achieve all sets
> within the range or exceed it, go up in weight next week.

The app applies that for you. Each exercise shows last session's numbers and a badge:

- **`↑ go up`** — your **heaviest** set reached the **top** of the rep range, every other set
  cleared the bottom, and you did at least the target number of sets. The weight box is
  pre-filled with last time's weight plus that exercise's increment.
- **`↗ building`** — same weight as the session before, but **more total reps**. You're
  overloading without adding load, which is how you earn the next jump. Same weight again.
- **`↓ fading`** — same weight, **fewer total reps**. This outranks "go up": adding load on
  top of falling volume buys a worse session, so the weight holds.
- **`= hold`** — the range wasn't met and reps didn't improve. Same weight again.
- **no badge** — no history for this lift yet.

Beating the top of the range still counts as hitting it. Suggestions anchor on the *heaviest*
set of the last session, so a lighter drop-off set doesn't walk the weight down over time.
Every suggestion is only a starting value — type over it whenever you want.

**Why the top of the range matters.** Requiring only the *bottom* promotes you the moment you
scrape the minimum, so you land below the range at the new weight and grind back. Requiring
the heaviest set to reach the top means you bank the reps first. For the same reason, rep
ranges should be **wider where the weight jump is coarser**: a 5kg plate is a rounding error
on a leg press and a doubling on a lateral raise. Set each exercise's increment to what your
gym actually stocks, or the app will suggest weights you can't load.

### Alternating exercises (Push A / Push B)

If you alternate two lifts between sessions — say incline DB press one Push day and machine
chest press the next — link them on the **Program** tab with **Alternate with**. Train then
lists only the one that's **due** (whichever of the two you did less recently), with a
**swap** link to do the other instead.

Each lift keeps its own history, suggestions and stall check. A lift with sets already logged
in the session always stays on screen, so swapping part-way through never loses anything.
Exercises without the setting show every session, as before.

### Stalled lifts

A lift is **stalled** when its last 3 sessions all failed to beat the best set before them.
"Best" is the estimated one-rep max of the session's best set (weight × (1 + reps ÷ 30)), so
adding weight and adding reps both count as progress. Stalled lifts get a card on Train and a
`⛔ stalled` badge while you log, each with one next step chosen from the pattern in your log:

- **Earned the jump but never took it** → the weight to go up to.
- **The weight jump is over 25% of the load** → widen the rep range or use smaller plates.
- **Reps falling at the same weight** → a ~10% deload for one session.
- **Trained less than every 10 days** → frequency is the fix.
- Otherwise → change one variable for 3–4 weeks.

### Sets per muscle

Hard sets each muscle got this week (◀ ▶ for earlier weeks) against a shaded 10–20 set target
zone. A set counts 1 for the main muscle and 0.5 for helpers (an incline press is chest 1,
front delts 0.5, triceps 0.5). Tap a muscle to see which exercises counted. Muscles come from
the exercise *name* via the keyword rules in `js/muscles.js`; anything unmatched shows as
"Other" — add a line there to teach it a new exercise.

### Estimated-max chart

One line per lift: the estimated max from each session's best set, with every new best
ringed. Tap or drag across the chart for a tooltip with that session's best set.

---

## Plan

- **Planner.** The week, Monday to Sunday. Tap **＋ Gym** on a day and the next workout in
  your split fills in.
- **Lock in.** 🔒 commits the week. Unlocking is allowed but counted, so walking back a
  commitment stays visible.
- **Did you go?** Never typed in — it is read off what you log on Train. ✅ done, ❌ missed,
  ⭐ bonus (trained without planning it).
- **Miss reasons.** For a missed day, pick why — Work, Tired, Sick, Social, Travel, Sore,
  Other — and add a note. Your most common reasons are tallied.
- **Tiles.** Gym days per week over the last 4 weeks, days this month, total gym days, total
  kg lifted.
- **Heatmap.** The last 26 weeks, coloured by day type, with missed planned days outlined,
  plus sessions per week and your longest gap.
- **Streak.** Consecutive weeks where you hit every day you planned.

---

## Google Sheet sync

Optional. Sessions push to a Google Sheet in your own Drive through a small script you
deploy yourself, so you can review and pivot on a computer. Three tabs:

| Sheet tab | What's in it |
|---|---|
| **Sets** | One row per set: `Date · Week · Day · Exercise · Set · Kg · Reps · In range? · Note` |
| **Program** | Your current exercise list, including each exercise's id — the program's only off-phone backup |
| **Plan** | One row per planned or bonus day: planned vs logged, status, miss reason, note |

Set it up once with **[`apps-script/README.md`](apps-script/README.md)**. After that it is
automatic. Logging works with no signal at the gym; anything unsent goes up the next time the
app has a connection. Rows are keyed on date + day + exercise + set, so retries and later
edits correct the sheet instead of duplicating rows. The script can only touch the one
spreadsheet it lives in.

---

## Updates and offline use

The app saves a copy of itself on your phone, so it opens with no signal. When there *is* a
connection it checks for a newer version every time you open it, and a small **"Updated to
vX"** message confirms when one arrived. If the network is connected but dead (gym wifi), it
gives up after 3 seconds and opens the saved copy.

## Back up your data

Everything is stored only on your phone, so use **Settings → Export data to file** every so
often (saves a `.json`). To restore on a new phone or after clearing browser data, use
**Import data from file**.

---

## Run it locally

You need [Node](https://nodejs.org) 22 or newer. From the repo folder:

```bash
node serve.mjs
```

Then open <http://localhost:8080>. (A server is needed because the offline features don't run
from a file opened directly.) If you have Python instead, `python3 -m http.server 8080` does
the same job.

## Run the tests

The tests check the app's logic — the progression rule, stalled-lift detection, alternating
exercises, the weekly planner, the muscle mapping, saved data, Google Sheet sync and the
offline service worker. They need Node and nothing else: no `npm install`.

```bash
node --test
```

Every line should start with `✔`, ending in a summary with `fail 0`. Run them before every
push. The files live in `tests/`, one per module (`tests/plan.test.mjs` covers `js/plan.js`,
and so on).

## Put it on your phone

1. Push this repo to GitHub and turn on **Settings → Pages** (source: `main` branch, `/ (root)`).
2. After a minute you get a URL like `https://<username>.github.io/<repo>/`.
3. Open it in Chrome on your phone → **Install** (or ⋮ → *Add to Home Screen*).

---

## Project structure

```
├── index.html            App shell: the four tabs (Train, Plan, Program, Settings)
├── css/style.css         All styling (mobile-first, light and dark)
├── js/
│   ├── app.js            Train and Settings screens, sync wiring, navigation
│   ├── plan-screen.js    The Plan screen
│   ├── program-screen.js The Program screen
│   ├── dom.js            Shared DOM helpers ($, flash, escaping, theme colours)
│   ├── storage.js        Saved data (localStorage, injected) + export/import
│   ├── program.js        Seed program, rep-range parsing, exercise ids
│   ├── progression.js    The coach's go-up / hold rule
│   ├── stalls.js         Stalled-lift detection and the next-step tip
│   ├── alternates.js     Alternating pairs: which one is due, what Train shows
│   ├── plan.js           Planner logic: statuses, streak, heatmap, tiles
│   ├── muscles.js        Exercise → muscle mapping, weekly sets per muscle
│   ├── calculations.js   Date maths and workout stats
│   ├── rest-timer.js     Rest countdown that survives closing the app
│   ├── sync.js           Sheet rows, offline queue, sending to the script
│   ├── charts.js         Hand-rolled SVG charts (no library)
│   └── chart-tip.js      Tap-to-read chart tooltips
├── apps-script/          The Google Sheet script and its setup guide
├── tests/                node --test suites, one per module
├── service-worker.js     Offline copy + fetching updates
├── manifest.webmanifest  Home-screen install details
├── icons/                App icons
└── serve.mjs             Tiny local server for testing
```

## Design notes

- **No dependencies, no build step.** Plain HTML, CSS and JavaScript modules.
- **Logic is kept apart from screens.** `progression.js`, `stalls.js`, `alternates.js`,
  `plan.js`, `muscles.js`, `calculations.js` and `program.js` never touch the page, and
  `storage.js` is handed its storage rather than reaching for it — which is what lets the
  tests run all of it in Node.
- **Saved data** (all in the phone's `localStorage`): `ht.program`, `ht.dayTypes`,
  `ht.sessions`, `ht.workoutStart`, `ht.plan`, `ht.planLocks`, `ht.syncSettings`,
  `ht.syncQueue`, plus small housekeeping keys (`ht.theme`, `ht.rest`, `ht.lastVersion`, sync
  status). Existing keys and shapes are never changed, only added to.
- **Stable exercise ids.** Sessions record an `exerciseId`, so renaming a lift keeps its
  history, charts and suggestions. Matching by name survives only as a fallback for older
  sessions.
- **Releasing a change:** bump the version in both `service-worker.js` (`CACHE`) and
  `index.html` (`#app-version`), and add any new JS file to `ASSETS` in the service worker.
  The tests fail if either is forgotten.
