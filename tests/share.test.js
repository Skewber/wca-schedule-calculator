// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
require('../src/engine.js');
require('../src/share.js');
const { Engine: E, Share: S } = globalThis;

const example = () => E.deserialize(fs.readFileSync(path.join(__dirname, '../examples/Kubkvarna 2022.schedule.json'), 'utf8'));
const there = async (comp) => E.deserialize(await S.unpack(await S.pack(comp)));

test('a link holds the complete competition and stays short', async () => {
  const comp = example();
  assert.deepEqual(await there(comp), comp);
  const text = await S.pack(comp);
  assert.match(text, /^[\w-]+$/);
  assert.ok(text.length < 1000, `${text.length} characters`);
});

test('rooms, changed settings, "no cutoff" and special characters survive', async () => {
  const comp = example();
  comp.name = 'Österreich Łódź 日本 🎲 & #?=%';
  comp.startDate = '2027-05-08';
  comp.extraTime = -2;
  comp.fixedSeating = true;
  comp.rooms.push({ name: 'Side room', timers: null, stages: 2 });
  for (const d of comp.days) d.rooms.push({ start: '', rows: [Object.assign(E.newRow('4x4'), { cutoff: 0, extra: -5, earliest: '13:30', fixed: 'no', format: 'Best of 3' })] });
  comp.settings.attempt.FTO = 3.3;
  comp.settings.activity.Lunch = 45;
  comp.settings.advance = 0.6;
  assert.deepEqual(await there(comp), comp);
  assert.deepEqual(await there(E.newCompetition()), E.newCompetition());
});

test('damaged links are refused', async () => {
  const text = await S.pack(example());
  const changed = text.slice(0, 300) + (text[300] === 'A' ? 'B' : 'A') + text.slice(301);
  for (const t of ['', 'abc', '%%%', text.slice(0, -1), text.slice(0, -20), text.slice(5), changed]) {
    await assert.rejects(S.unpack(t), /incomplete or damaged/, t.slice(0, 20));
  }
});

test('a small link that unpacks to something huge is refused', async () => {
  const bomb = zlib.deflateSync(Buffer.alloc(50e6, 32)).toString('base64url');
  await assert.rejects(S.unpack(bomb), /incomplete or damaged/);
});
