/*
 * The history of a live schedule: what it looked like after each change, and what the change was in
 * words. live.js stores the changes, as made by Flat.diff. No browser APIs, so it also runs in the
 * Node tests.
 */
(function (root) {
  'use strict';
  const E = root.Engine, F = root.Flat;

  /** Everybody with the link can write entries, so nothing about them is taken for granted */
  function readEntry(entry) {
    if (!entry || typeof entry.n !== 'number' || typeof entry.t !== 'number') return null;
    let change;
    try { change = JSON.parse(entry.c); } catch { return null; }
    const simple = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
    if (!change || !Object.values(change).every((c) => Array.isArray(c) && c.length === 2 && c.every(simple))) return null;
    return { n: entry.n, time: entry.t, by: String(entry.by).slice(0, 40), to: typeof entry.to === 'number' ? entry.to : null, change };
  }

  /**
   * The versions of a schedule, oldest first: { time, by, to, before, after }, the last two as in
   * flat.js. `log` is what the database has, `now` the schedule at that moment or shortly before.
   */
  function versions(log, now) {
    const entries = Object.values(log || {}).map(readEntry).filter(Boolean).sort((a, b) => a.n - b.n);
    // Back to the start: every value is what it was before it was changed for the first time.
    const first = {};
    for (const { change } of entries) for (const [path, [a]] of Object.entries(change)) if (!Object.hasOwn(first, path)) first[path] = a;
    let state = F.apply(now, first);
    return entries.map(({ change, ...entry }) => {
      const before = state;
      state = F.apply(state, F.values(change));
      return { ...entry, before, after: state };
    }).filter((v, i) => i === 0 || F.diff(v.before, v.after));
  }

  const empty = (show) => (v) => (v === null ? 'empty' : show(v));
  const text = empty((v) => `“${v}”`), plain = empty(String), limit = empty(E.formatLimit);
  const minutes = empty((v) => `${+v.toFixed(2)} min`);
  const FIELDS = {
    title: ['name', text], timeLimit: ['time limit', limit], cumulative: ['cumulative limit', limit],
    cutoff: ['cutoff', (v) => (v === 0 ? 'none' : limit(v))], competitors: ['competitors', plain], duration: ['duration', minutes],
    advance: ['advance', empty(E.formatAdvance)], earliest: ['not before', plain], format: ['format', plain], fixed: ['fixed seating', plain], extra: ['extra minutes', plain],
    makesCutoff: ['make cutoff / cumulative', plain], groups: ['groups', plain], stages: ['stages', plain], timers: ['timers', plain],
    actual: ['actual duration', minutes],
  };
  const GENERAL = {
    name: ['Competition name', text], startDate: ['First day', plain],
    fixedSeating: ['Fixed seating', (v) => (v ? 'yes' : 'no')], extraTime: ['Extra minutes per round', (v) => String(v || 0)],
  };

  /** Finds rooms, days and rows by their id, with the names that people know them by */
  function look(flat) {
    const comp = F.unflatten(flat), result = E.compute(comp);
    const rooms = new Map(comp.rooms.map((r, i) => [r.id, { ...r, label: E.roomName(comp, i) }]));
    const days = new Map(comp.days.map((d, i) => [d.id, { label: `Day ${i + 1}`, start: new Map(d.rooms.map((p, j) => [comp.rooms[j].id, p.start])) }]));
    const rows = new Map();
    comp.days.forEach((d, i) => d.rooms.forEach((p, j) => p.rows.forEach((row, n) => {
      const { name, round } = result.days[i].rooms[j].rows[n];
      rows.set(row.id, { ...row, plan: `${d.id}/${comp.rooms[j].id}`, index: n, label: [name || row.item, round].filter(Boolean).join(' ') });
    })));
    return { comp, rooms, days, rows };
  }

  /** What is different, as a list of short texts */
  function describe(before, after) {
    const a = look(before), b = look(after), lines = [];
    const compare = (label, show, x, y) => { if (x !== y) lines.push(`${label}: ${show(x)} → ${show(y)}`); };
    const none = (v) => (v === '' || v === undefined ? null : v);
    const only = (x, y) => [...x].filter(([id]) => !y.has(id)).map(([, v]) => v.label);
    const both = (kind) => [...b[kind]].filter(([id]) => a[kind].has(id)).map(([id, y]) => [a[kind].get(id), y]);

    for (const [f, [label, show]] of Object.entries(GENERAL)) compare(label, show, none(a.comp[f]), none(b.comp[f]));
    const kinds = ['rooms', 'days', 'rows'];
    const added = kinds.flatMap((k) => only(b[k], a[k])), removed = kinds.flatMap((k) => only(a[k], b[k]));
    if (added.length) lines.push(`Added: ${added.join(', ')}`);
    if (removed.length) lines.push(`Removed: ${removed.join(', ')}`);

    for (const [x, y] of both('rooms')) {
      compare(`${x.label}, name`, text, none(x.name), none(y.name));
      for (const f of ['timers', 'stages']) compare(`${y.label}, ${f}`, plain, x[f], y[f]);
    }
    for (const [x, y] of both('days')) {
      for (const [id, start] of y.start) {
        const where = b.rooms.size > 1 ? `${y.label}, ${b.rooms.get(id).label}` : y.label;
        if (x.start.has(id)) compare(`${where}, starts at`, plain, none(x.start.get(id)), none(start));
      }
    }
    const moved = [];
    for (const [x, y] of both('rows')) {
      // The position alone can also change without a move, when there is no number left in between.
      if (x.plan !== y.plan || x.pos !== y.pos && x.index !== y.index) moved.push(y.label);
      if (x.item !== y.item) lines.push(`${x.label} replaced by ${y.label}`);
      else for (const [f, [label, show]] of Object.entries(FIELDS)) compare(`${y.label}, ${label}`, show, none(x[f]), none(y[f]));
    }
    if (moved.length) lines.push(`Moved: ${moved.join(', ')}`);
    if ((before.settings ?? null) !== (after.settings ?? null)) lines.push('Calculation settings changed');
    return lines;
  }

  root.History = { versions, describe };
})(typeof globalThis !== 'undefined' ? globalThis : this);
