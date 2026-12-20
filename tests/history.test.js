// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/engine.js');
require('../src/flat.js');
require('../src/history.js');
require('../src/live.js');
const { patched } = require('./rules.js');
const { Engine: E, Flat: F, History: H, Live: L } = globalThis;

/** Makes the given changes one after the other, as a log like the one in the database */
function history(comp, ...steps) {
  const log = {}, states = [F.flatten(comp)];
  steps.forEach((step, i) => {
    step(comp);
    states.push(F.flatten(comp));
    log[`e${i}`] = { n: i + 1, t: 1000 * i, by: `P${i}`, c: JSON.stringify(F.diff(states[i], states[i + 1]) || {}) };
  });
  return { log, states, now: states.at(-1) };
}
const rowsOf = (c) => c.days[0].rooms[0].rows;
function plan(...rows) {
  const c = E.newCompetition();
  c.rooms[0].timers = 10;
  rowsOf(c).push(...rows.map(([item, values]) => Object.assign(E.newRow(item), values)));
  return c;
}
const words = (h) => H.versions(h.log, h.now).map((v) => H.describe(v.before, v.after));

test('every earlier version can be brought back', () => {
  const h = history(plan(['3x3', { timeLimit: 10, competitors: 80 }], ['Lunch']),
    (c) => rowsOf(c).push(E.newRow('Awards')), (c) => { rowsOf(c)[0].competitors = 60; }, (c) => E.removeRow(c, 0, 0, 0), (c) => { c.name = 'Öpen'; });
  const versions = H.versions(h.log, h.now);
  versions.forEach((v, i) => {
    assert.equal(F.diff(v.before, h.states[i]), null);
    assert.equal(F.diff(v.after, h.states[i + 1]), null);
  });
  assert.deepEqual(versions.map((v) => v.by), ['P0', 'P1', 'P2', 'P3']);
});

test('the oldest entries may be missing, and unusable ones are ignored', () => {
  const h = history(plan(['3x3']), ...[50, 60, 70].map((n) => (c) => { rowsOf(c)[0].competitors = n; }));
  delete h.log.e0;
  Object.assign(h.log, { x: null, y: { n: 9, t: 1, by: 'x', c: '{' }, z: { n: 10, t: 1, by: 'x', c: '{"name":[null,{"a":1}]}' } });
  const versions = H.versions(h.log, h.now);
  assert.equal(versions.length, 2);
  assert.equal(F.diff(versions[0].before, h.states[1]), null);
  assert.deepEqual(H.versions(null, h.now), []);
});

test('two people changing the same value at once: the order in the database counts', () => {
  const c = (a, b) => JSON.stringify({ name: [a, b] });
  const versions = H.versions({ e1: { n: 1, t: 1, by: 'A', c: c('old', 'a') }, e2: { n: 2, t: 2, by: 'B', c: c('old', 'b') } }, { name: 'b' });
  assert.deepEqual(versions.map((v) => [v.before.name, v.after.name]), [['old', 'a'], ['a', 'b']]);
});

test('changes are described in words', () => {
  const h = history(plan(['3x3', { timeLimit: 10, competitors: 80 }], ['3x3'], ['Lunch'], ['2x2', { timeLimit: 10, competitors: 50 }]),
    (c) => { rowsOf(c)[0].competitors = 60; }, (c) => { rowsOf(c)[0].cutoff = 1.5; }, (c) => rowsOf(c).splice(2, 1), (c) => rowsOf(c).push(E.newRow('4x4')),
    (c) => rowsOf(c).unshift(rowsOf(c).splice(2, 1)[0]), (c) => { c.days[0].rooms[0].start = '08:30'; }, (c) => { c.settings.advance = 0.5; },
    (c) => { c.name = 'A'; c.fixedSeating = true; }, (c) => { c.rooms[0].timers = 12; });
  assert.deepEqual(words(h), [['3x3 Round 1, competitors: 80 → 60'], ['3x3 Round 1, cutoff: empty → 1:30'], ['Removed: Lunch'], ['Added: 4x4 Round 1'],
    ['Moved: 2x2 Round 1'], ['Day 1, starts at: 09:00 → 08:30'], ['Calculation settings changed'], ['Competition name: empty → “A”', 'Fixed seating: no → yes'], ['Main room, timers: 10 → 12']]);
});

// ---- the access rules ----

const code = L.newCode(), rules = JSON.parse(L.rules(code)), now = 1e12, MINUTE = 60000;
const entry = (n, more) => ({ n, t: { '.sv': 'timestamp' }, by: 'Anna', c: '{}', ...more });
const start = { 'codes/x': code, 'live/x/v': 2, 'live/x/n': 0, 'log/x/e000': entry(0) };
const started = patched(rules, {}, start, now);
const change = (n, key, more) => ({ 'live/x/name': `N${n}`, 'live/x/n': n, [`log/x/${key}`]: entry(n, more) });

test('only with the organiser code can a schedule be started or ended', () => {
  assert.equal(started.log.x.e000.t, now);
  assert.equal(patched(rules, {}, { ...start, 'codes/x': 'guess' }), null);
  assert.equal(patched(rules, {}, { 'live/x/v': 2 }), null);
  assert.equal(patched(rules, {}, { 'log/x/e000': entry(0) }), null);
  const end = (c) => patched(rules, started, { 'codes/x': `${c}:end`, 'live/x': null, 'log/x': null });
  assert.deepEqual(end(code), { codes: { x: `${code}:end` } });
  assert.equal(end('guess'), null);
  assert.equal(patched(rules, started, { 'live/x': null }), null);
});

test('everyone can add to the history, but not change or remove what is new', () => {
  const one = patched(rules, started, change(1, 'e001'), now + 1);
  assert.equal(one.live.x.name, 'N1');
  assert.equal(patched(rules, one, change(1, 'e001'), now + 2), null);
  assert.equal(patched(rules, one, { 'log/x/e001/by': 'Bob' }, now + 2), null);
  for (const path of ['log/x/e001', 'log/x/e001/c', 'log/x', 'log']) assert.equal(patched(rules, one, { [path]: null }, now + 2), null, path);
  assert.ok(patched(rules, one, change(1001, 'e001'), now + 11 * MINUTE)); // the oldest makes room
  assert.equal(patched(rules, one, { 'log/x/e001': null }, now + 11 * MINUTE), null);
});

test('the history only takes complete entries of a limited size', () => {
  for (const [key, more] of [['e1'], ['x001'], ['e0001'], ['e001', { by: '' }], ['e001', { by: 'x'.repeat(41) }], ['e001', { t: now - 5 }], ['e001', { c: 'x'.repeat(60001) }], ['e001', { c: null }], ['e001', { more: 1 }]]) {
    assert.equal(patched(rules, started, change(1, key, more), now), null, `${key} ${JSON.stringify(more || '').slice(0, 40)}`);
  }
  assert.ok(patched(rules, started, change(1, 'e001', { to: now }), now));
});

test('a schedule can only contain what the planner writes', () => {
  const comp = E.deserialize(require('node:fs').readFileSync(require('node:path').join(__dirname, '../examples/Kubkvarna 2022.schedule.json'), 'utf8'));
  const all = Object.fromEntries(Object.entries(F.flatten(comp)).map(([p, v]) => [`live/x/${p}`, v]));
  assert.ok(patched(rules, started, { ...all, 'live/x/seen/abc': 5 }, now));
  assert.ok(patched(rules, started, { 'live/x/rows/abc/advance': '16' }, now)); // the advancement of a round
  for (const bad of [{ 'live/x/junk': 1 }, { 'live/x/rows/abcd/pos': 1 }, { 'live/x/name': 'x'.repeat(201) }, { 'live/x/rows/abc/junk': 1 }]) assert.equal(patched(rules, started, bad, now), null, JSON.stringify(bad).slice(0, 50));
});
