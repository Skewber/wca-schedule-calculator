// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../src/engine.js');
const E = globalThis.Engine;

const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

/** One-day competition from [item, fields] pairs, with everything required filled in */
function comp(rows, extra = {}) {
  const c = E.newCompetition();
  Object.assign(c, { name: 'Test', timers: 16, stages: 1 }, extra);
  c.days[0].rows = rows.map(([item, f]) => Object.assign(E.newRow(item), f));
  return c;
}
const run = (rows, extra) => {
  const r = E.compute(comp(rows, extra));
  return { rows: r.days[0].rows, issues: r.issues, day: r.days[0] };
};

test('reproduces every calculated cell of the Kubkvarna 2022 sheet', () => {
  const result = E.compute(E.deserialize(read('../examples/Kubkvarna 2022.schedule.json')));
  const rows = result.days.flatMap((d) => d.rows);
  const expected = JSON.parse(read('kubkvarna-expected.json'));
  assert.equal(rows.length, expected.length);
  assert.deepEqual(result.issues, []);
  rows.forEach((row, i) => {
    const want = expected[i], at = `${want.item} (row ${i})`;
    assert.equal(E.formatClock(row.start), want.start, at);
    assert.equal(E.formatClock(row.end), want.end, at);
    for (const key of ['competitors', 'makesCutoff', 'duration', 'groups', 'perGroup', 'timePerGroup', 'efficientTimers', 'attemptTime', 'minAttempts', 'maxAttempts']) {
      if (typeof want[key] !== 'number') continue;
      // openpyxl gives full precision, so these must agree to well below a second
      assert.ok(Math.abs(row[key] - want[key]) < 1e-6, `${at} ${key}: ${row[key]} instead of ${want[key]}`);
    }
    if (want.format) assert.equal(row.format, want.format, at);
  });
});

test('missing required fields are reported and make the following times unknown', () => {
  const { rows, issues } = run([['4x4', {}], ['Lunch', {}]]);
  assert.deepEqual(issues.map((i) => i.field), ['timeLimit', 'cutoff', 'competitors']);
  assert.ok(issues.every((i) => i.level === 'error' && i.row === 0));
  assert.equal(rows[0].start, 540);
  assert.equal(rows[0].end, null);
  assert.equal(rows[1].start, null);
});

test('general required fields are reported', () => {
  const c = E.newCompetition();
  c.days[0].start = '';
  assert.deepEqual(E.compute(c).issues.map((i) => i.field), ['name', 'timers', 'start', null]);
});

test('"no cutoff" satisfies the cutoff requirement', () => {
  const { rows, issues } = run([['4x4', { timeLimit: 5, competitors: 30, noCutoff: true }]]);
  assert.deepEqual(issues, []);
  assert.equal(rows[0].minAttempts, 5);
});

test('rounds are numbered across days and the last one is the final', () => {
  const c = comp([['3x3', { timeLimit: 10, competitors: 100 }], ['3x3', {}]]);
  c.days.push({ start: '09:00', rows: [E.newRow('3x3')] });
  const r = E.compute(c);
  assert.deepEqual(r.days.flatMap((d) => d.rows.map((x) => x.round)), ['Round 1', 'Round 2', 'Final']);
  assert.deepEqual(r.days.flatMap((d) => d.rows.map((x) => x.competitors)), [100, 75, 56]);
  assert.equal(r.days[1].rows[0].timeLimit, 10);
});

test('a changed round 2 size carries on to round 3', () => {
  const { rows } = run([['3x3', { timeLimit: 10, competitors: 100 }], ['3x3', { competitors: 40 }], ['3x3', {}]]);
  assert.equal(rows[2].competitors, 30);
});

test('a fifth round is refused', () => {
  const { issues } = run([['3x3', { timeLimit: 10, competitors: 200 }], ['3x3', {}], ['3x3', {}], ['3x3', {}], ['3x3', {}]]);
  assert.ok(issues.some((i) => i.level === 'error' && /too many rounds/.test(i.message)));
});

test('FMC and Multi-Blind rows are single attempts', () => {
  const labels = (k) => run(Array.from({ length: k }, () => ['3x3 FMC', {}])).rows.map((r) => [r.round, r.format]);
  assert.deepEqual(labels(2), [['Round 1 - Attempt 1', 'Best of 2'], ['Round 1 - Attempt 2', 'Best of 2']]);
  assert.deepEqual(labels(4)[0], ['Round 1 - Attempt 1', 'Mean of 3']);
  assert.deepEqual(labels(4)[3], ['Final - Attempt 1', 'Best of 1']);
  assert.equal(run([['3x3 MBLD', { extra: 5 }]]).rows[0].duration, 80);
});

test('activities use their default duration unless another is given', () => {
  const { rows, issues } = run([['Lunch', {}], ['Lunch', { duration: 90 }], [E.CUSTOM, { title: 'Speech', duration: 7 }], [E.CUSTOM, {}]], { extraTime: 10 });
  assert.deepEqual(rows.map((r) => r.duration), [60, 90, 7, null]);
  assert.equal(rows[2].end, 700); // 9:00 + 157 min, rounded up to the next 5
  assert.deepEqual(issues.map((i) => i.field), ['title', 'duration']);
});

test('a day running past midnight is flagged', () => {
  const { issues, day } = run([['Lunch', { duration: 1000 }]]);
  assert.ok(issues.some((i) => /past midnight/.test(i.message)));
  assert.equal(E.formatClock(day.end), '01:40');
});

test('limits can be written as m:ss or as decimal minutes', () => {
  for (const t of ['2:30', '2.5', '2,5', ' 2:30.00 ']) assert.equal(E.parseLimit(t), 2.5);
  for (const t of ['', 'abc', '2:75', '0', '-1', '1:2:3']) assert.ok(Number.isNaN(E.parseLimit(t)), t);
  assert.equal(E.formatLimit(2.5), '2:30');
  assert.equal(E.formatLimit(60), '60:00');
  assert.equal(E.formatLimit(E.parseLimit('0:20')), '0:20');
});

test('saving and loading keeps everything, and foreign files are refused', () => {
  const c = comp([['4x4', { timeLimit: 5, cutoff: 1.5, competitors: 30, extra: -5, fixed: 'yes', format: 'Best of 3', actual: 44 }]], { startDate: '2027-05-01' });
  c.settings.attempt['4x4'] = 3.1;
  assert.deepEqual(E.deserialize(E.serialize(c)), c);
  assert.throws(() => E.deserialize('{"a":1}'), /not a file saved by/);
  assert.throws(() => E.deserialize('PK..'), /damaged/);
});

test('broken values in a file are dropped, not trusted', () => {
  const c = E.deserialize(JSON.stringify({
    format: 'wca-schedule-planner', version: 1, name: 5, timers: 'x', settings: { attempt: { '3x3': -4 }, advance: 'a' },
    days: [{ start: '99:99', rows: [{ item: 'constructor' }, null, { item: '3x3', competitors: 1.5, format: 'x' }] }],
  }));
  assert.equal(c.name, '');
  assert.equal(c.timers, null);
  assert.equal(c.settings.attempt['3x3'], 2.375);
  assert.equal(c.settings.advance, 0.75);
  assert.deepEqual(c.days, [{ start: '', rows: [E.newRow('3x3')] }]);
});
