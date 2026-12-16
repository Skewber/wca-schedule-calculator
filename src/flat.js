/*
 * A competition as a flat list of single values, e.g. { 'rows/k3f/cutoff': 1.5, ... }. Changes can
 * then be described as "this value was that", which undo and live editing are built on: changes to
 * different values never get in each other's way.
 *
 * Rooms, days and rows get an `id` that stays the same when they are moved, and a `pos` that puts
 * them in order. Standard values are left out. No browser APIs, so it also runs in the Node tests.
 */
(function (root) {
  'use strict';
  const E = root.Engine;

  // Ids start with a letter because the database turns numbers into lists. They are short on
  // purpose: the access rules (live.js) allow no others, which limits the size of a schedule.
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz', CHARS = LETTERS + '0123456789';
  function newId(used = new Set()) {
    const any = (chars) => chars[Math.floor(Math.random() * chars.length)];
    let id;
    do id = any(LETTERS) + any(CHARS) + any(CHARS); while (used.has(id));
    return id;
  }

  function giveIds(list) {
    const used = new Set(list.map((x) => x.id));
    for (const x of list) if (!x.id) used.add(x.id = newId(used));
  }

  const before = (a, b) => a.pos < b.pos || a.pos === b.pos && a.id < b.id;
  const order = (a, b) => (before(a, b) ? -1 : 1);

  /** Make the positions match the order of the list while changing as few of them as possible */
  function givePositions(list) {
    // The longest series that is already in order keeps its positions.
    const best = [];
    list.forEach((x, i) => {
      best[i] = typeof x.pos === 'number' ? [i] : [];
      for (let j = 0; best[i].length && j < i; j++) {
        if (best[j].length && before(list[j], x) && best[j].length + 1 > best[i].length) best[i] = [...best[j], i];
      }
    });
    const keep = new Set(best.reduce((a, b) => (b.length > a.length ? b : a), []));
    for (let i = 0; i < list.length;) {
      if (keep.has(i)) { i++; continue; }
      let end = i;
      while (end < list.length && !keep.has(end)) end++;
      const low = i ? list[i - 1].pos : end < list.length ? list[end].pos - (end - i + 1) : 0;
      const step = end < list.length ? (list[end].pos - low) / (end - i + 1) : 1;
      if (step < 1e-9) return list.forEach((x, n) => { x.pos = n + 1; }); // no space left in between
      for (let n = i; n < end; n++) list[n].pos = low + step * (n - i + 1);
      i = end;
    }
  }

  /** Also gives everything in `comp` that is new an id and a position */
  function flatten(comp) {
    const flat = {};
    const put = (path, v) => { if (v !== null && v !== undefined && v !== '' && v !== false) flat[path] = v; };
    const plans = comp.days.flatMap((d) => d.rooms);
    giveIds(comp.rooms);
    giveIds(comp.days);
    giveIds(plans.flatMap((p) => p.rows));
    for (const list of [comp.rooms, comp.days, ...plans.map((p) => p.rows)]) givePositions(list);

    put('name', comp.name);
    put('startDate', comp.startDate);
    put('fixedSeating', comp.fixedSeating);
    put('extraTime', comp.extraTime || null);
    const settings = E.changedSettings(comp.settings);
    if (Object.keys(settings).length) flat.settings = JSON.stringify(settings);
    for (const r of comp.rooms) for (const f of ['pos', 'name', 'timers', 'stages']) put(`rooms/${r.id}/${f}`, r[f]);
    for (const d of comp.days) {
      put(`days/${d.id}/pos`, d.pos);
      d.rooms.forEach((plan, i) => {
        put(`days/${d.id}/start/${comp.rooms[i].id}`, plan.start);
        for (const row of plan.rows) {
          const at = `rows/${row.id}/`;
          put(at + 'day', d.id);
          put(at + 'room', comp.rooms[i].id);
          for (const [f, v] of Object.entries(row)) if (f !== 'id') put(at + f, v);
        }
      });
    }
    return flat;
  }

  /** Back to a competition. Leftovers, such as a value of a row that somebody else removed, are ignored. */
  function unflatten(flat) {
    const tree = {};
    for (const [path, v] of Object.entries(flat)) {
      const keys = path.split('/'), last = keys.pop();
      let node = tree;
      for (const k of keys) node = Object.hasOwn(node, k) && typeof node[k] === 'object' ? node[k] : (node[k] = {});
      node[last] = v;
    }
    const list = (o) => Object.entries(o && typeof o === 'object' ? o : {})
      .map(([id, x]) => ({ ...x, id })).filter((x) => typeof x.pos === 'number').sort(order);
    const rooms = list(tree.rooms), days = list(tree.days), rows = list(tree.rows).filter((r) => E.isItem(r.item));
    let settings = {};
    try { settings = JSON.parse(tree.settings); } catch { /* none, or unreadable: standard values */ }

    const at = (d, r) => rows.filter((x) => x.day === d.id && x.room === r.id);
    const comp = E.sanitize({
      ...tree, rooms, settings,
      days: days.map((d) => ({ rooms: rooms.map((r) => ({ start: d.start && d.start[r.id], rows: at(d, r) })) })),
    });
    const mark = (x, from) => Object.assign(x, { id: from.id, pos: from.pos });
    rooms.forEach((r, i) => mark(comp.rooms[i], r));
    days.forEach((d, i) => {
      mark(comp.days[i], d);
      rooms.forEach((r, j) => at(d, r).forEach((x, n) => mark(comp.days[i].rooms[j].rows[n], x)));
    });
    return comp;
  }

  /** The changes from one flat list to another: { path: [old, new] } with null for "not there", or null */
  function diff(from, to) {
    const change = {};
    for (const path of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const a = from[path] ?? null, b = to[path] ?? null;
      if (a !== b) change[path] = [a, b];
    }
    return Object.keys(change).length ? change : null;
  }

  const invert = (change) => Object.fromEntries(Object.entries(change).map(([path, [a, b]]) => [path, [b, a]]));
  /** Only the new values: { path: value or null } */
  const values = (change) => Object.fromEntries(Object.entries(change).map(([path, [, b]]) => [path, b]));

  /** `flat` with the given values set; null removes */
  function apply(flat, patch) {
    const out = { ...flat };
    for (const [path, v] of Object.entries(patch)) {
      if (v === null) delete out[path];
      else out[path] = v;
    }
    return out;
  }

  /** Like apply(), but leaves everything alone that is no longer as the change left it */
  function applyWhereUnchanged(flat, change) {
    return apply(flat, values(Object.fromEntries(Object.entries(change).filter(([path, [a]]) => (flat[path] ?? null) === a))));
  }

  root.Flat = { newId, flatten, unflatten, diff, invert, values, apply, applyWhereUnchanged };
})(typeof globalThis !== 'undefined' ? globalThis : this);
