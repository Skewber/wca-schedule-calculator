// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../src/engine.js');
require('../src/flat.js');
const { Engine: E, Flat: F } = globalThis;

const example = () => E.deserialize(fs.readFileSync(path.join(__dirname, '../examples/Kubkvarna 2022.schedule.json'), 'utf8'));
const items = (comp) => comp.days.map((d) => d.rooms.map((p) => p.rows.map((r) => r.item)));
/** One day and one room with these rows */
function plan(...names) {
  const c = E.newCompetition();
  c.days[0].rooms[0].rows = names.map((n) => E.newRow(n));
  return c;
}
const rowsOf = (c) => c.days[0].rooms[0].rows;
const copy = (comp) => F.unflatten(F.flatten(comp));

test('flat and back gives the same competition', () => {
  const comp = example();
  comp.name = 'Öpen';
  comp.fixedSeating = true;
  comp.extraTime = -3;
  comp.rooms.push({ name: '', timers: null, stages: null });
  for (const d of comp.days) d.rooms.push({ start: '', rows: [Object.assign(E.newRow('4x4'), { cutoff: 0, extra: 0, earliest: '13:30' })] });
  comp.settings.advance = 0.5;
  comp.settings.attempt['6x6 / 7x7'] = 9;
  const back = copy(comp);
  assert.equal(E.serialize(back), E.serialize(comp));
  assert.equal(F.diff(F.flatten(comp), F.flatten(back)), null);
});

test('moving a row changes only where it is, and adding one touches no other row', () => {
  const c = plan('2x2', '3x3', '4x4', '5x5');
  const before = F.flatten(c), rows = rowsOf(c), id = rows[3].id;
  rows.unshift(rows.pop());
  assert.deepEqual(Object.keys(F.diff(before, F.flatten(c))), [`rows/${id}/pos`]);
  const then = F.flatten(c), added = E.newRow('Lunch');
  rows.splice(2, 0, added);
  assert.ok(Object.keys(F.diff(then, F.flatten(c))).every((p) => p.startsWith(`rows/${added.id}/`)));
  assert.deepEqual(items(copy(c)), items(c));
});

test('the order survives any number of moves', () => {
  const c = plan('2x2', '3x3', '4x4', '5x5', 'Lunch', 'Clock');
  for (let i = 0; i < 500; i++) {
    const rows = rowsOf(c), [row] = rows.splice(i * 7 % 6, 1);
    rows.splice(i % 3 ? 1 : i * 5 % 6, 0, row); // again and again into the same gap
    assert.deepEqual(items(copy(c)), items(c));
  }
});

test('changes of two people to different things are both kept', () => {
  const start = F.flatten(plan('2x2', '3x3', '4x4'));
  const a = F.unflatten(start), b = F.unflatten(start);
  rowsOf(a)[0].competitors = 50;
  rowsOf(a).push(E.newRow('Awards'));
  rowsOf(b)[0].timeLimit = 5;
  rowsOf(b).splice(1, 1);
  const merged = [a, b].reduce((flat, c) => F.apply(flat, F.values(F.diff(start, F.flatten(c)))), start);
  const c = F.unflatten(merged);
  assert.deepEqual(items(c), [[['2x2', '4x4', 'Awards']]]);
  assert.deepEqual([rowsOf(c)[0].competitors, rowsOf(c)[0].timeLimit], [50, 5]);
});

test('a change to a row that somebody else removed does not bring back half a row', () => {
  const c = plan('2x2', '3x3'), flat = F.flatten(c), id = rowsOf(c)[0].id;
  const gone = F.apply(flat, Object.fromEntries(Object.keys(flat).filter((p) => p.startsWith(`rows/${id}/`)).map((p) => [p, null])));
  assert.deepEqual(items(F.unflatten({ ...gone, [`rows/${id}/competitors`]: 9 })), [[['3x3']]]);
});

test('undo leaves alone what somebody else has changed since', () => {
  const c = plan('2x2'), before = F.flatten(c), id = rowsOf(c)[0].id;
  Object.assign(rowsOf(c)[0], { competitors: 50, timeLimit: 5 });
  const after = F.flatten(c), mine = F.diff(before, after);
  const now = { ...after, [`rows/${id}/competitors`]: 60 };
  assert.deepEqual(F.applyWhereUnchanged(now, F.invert(mine)), { ...before, [`rows/${id}/competitors`]: 60 });
});

test('nonsense from outside is dropped', () => {
  const c = F.unflatten({ name: 5, settings: '{broken', 'rooms/aaa/pos': 1, 'days/bbb/pos': 1, 'days/bbb/start/aaa': '99:99', 'rows/ccc/item': 'constructor', 'rows/ccc/pos': 1, '__proto__/x': 1, 'rows/ddd': 3 });
  assert.equal(c.name, '');
  assert.deepEqual(items(c), [[[]]]);
  assert.equal({}.x, undefined);
  assert.equal(F.unflatten({}).rooms.length, 1);
});
