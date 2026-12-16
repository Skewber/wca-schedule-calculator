// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/engine.js');
require('../src/flat.js');
require('../src/live.js');
const { Live: L } = globalThis;

const DB = 'wca-x-default-rtdb.europe-west1.firebasedatabase.app';

test('the setup is understood in every form it is likely to be pasted in', () => {
  for (const t of [DB, `https://${DB}`, ` https://${DB}/ `, `const firebaseConfig = {\n  apiKey: "k",\n  databaseURL: "https://${DB}",\n  projectId: "wca-x"\n};`]) {
    assert.deepEqual(L.parseSetup(t), { db: DB }, t);
  }
  assert.deepEqual(L.parseSetup('databaseURL: "https://old-style.firebaseio.com"'), { db: 'old-style.firebaseio.com' });
  const setup = { db: DB, code: L.newCode() };
  assert.deepEqual(L.parseSetup(`Hi, here it is:\n${L.setupText(setup)}\nBye`), setup);
});

test('a config from before the database existed is explained', () => {
  const config = 'const firebaseConfig = { apiKey: "k", authDomain: "wca-x.firebaseapp.com", projectId: "wca-x", storageBucket: "wca-x.firebasestorage.app" };';
  assert.throws(() => L.parseSetup(config), /no “databaseURL”/);
  assert.throws(() => L.parseSetup('hello'), /No address/);
});

test('links lead to Firebase databases only', () => {
  const target = { db: DB, id: 'A'.repeat(22) };
  assert.deepEqual(L.parseLink(L.link(target)), target);
  for (const db of ['evil.com', `${DB}.evil.com`, `evil.com/${DB}`, `a@${DB}`, `x.y.z.firebaseio.com`, '127.0.0.1:80?ns=x', '']) {
    assert.equal(L.parseLink(L.link({ ...target, db })), null, db);
  }
  for (const hash of ['', '#live=', `#live=${DB}/short`, `#live=${DB}`, `#live=%/${target.id}`]) assert.equal(L.parseLink(hash), null, hash);
});

test('the rules are valid JSON and contain the code', () => {
  const code = L.newCode();
  assert.match(code, /^[\w-]{24}$/);
  assert.ok(JSON.parse(L.rules(code)).rules.live.$id);
  assert.ok(L.rules(code).includes(`'${code}'`));
});
