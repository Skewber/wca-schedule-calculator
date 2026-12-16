/*
 * Live editing: several people change the same schedule at the same time. It is kept in a Firebase
 * Realtime Database that belongs to whoever started it; this file contains no address of one.
 * Only the REST interface is used (fetch and EventSource), so Google's library is not needed.
 *
 * In the database:
 *   live/<id>/...    the schedule as in flat.js, plus v (format), seen/<client> (see Session) and
 *                    n, the number of changes so far
 *   log/<id>/e<...>  the last 1000 changes: n (number), t (time), by (name), c (the change as made by
 *                    Flat.diff) and, if an older version was restored, to (its time)
 *   codes/<id>       the organiser code, needed to start or end a schedule. Nobody can read it.
 * Whoever knows an <id> can change that schedule. It is random, and ids cannot be listed.
 */
(function (root) {
  'use strict';
  const E = root.Engine, F = root.Flat;
  const FORMAT = 2; // 1 had no log
  const CHANGE_SIZE = 60000; // characters

  // The log cannot grow without limit: the newest entry takes the place of the oldest one. The
  // access rules only allow that for entries older than ten minutes, so if two people use the same
  // number at the same moment, the second one is refused and tries again with the next number.
  const entryKey = (n) => `e${String(n % 1000).padStart(3, '0')}`;
  const entry = (n, by, change, to) => ({ n, t: { '.sv': 'timestamp' }, by, c: JSON.stringify(change), ...(to && { to }) });

  // ---- addresses, links and setup ---------------------------------------------------------

  // Only real Firebase databases, so that a link cannot make the page talk to just any server.
  const HOST = /[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)(?![\w.-])/;
  // For the tests: the emulator, and only if the planner itself runs on the same computer.
  const LOCAL = /^127\.0\.0\.1:\d+\?ns=[a-z0-9-]+$/;
  const isDatabase = (db) => new RegExp(`^${HOST.source}$`).test(db)
    || LOCAL.test(db) && !!root.location && root.location.hostname === '127.0.0.1';

  function address(db, path) {
    const [host, query] = db.split('?');
    return `${query ? 'http' : 'https'}://${host}/${path}.json${query ? '?' + query : ''}`;
  }

  function random(length) {
    const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => CHARS[b & 63]).join('');
  }

  const link = ({ db, id }) => `#live=${encodeURIComponent(db)}/${id}`;
  function parseLink(hash) {
    const m = /^#live=([^/]+)\/([\w-]{22})$/.exec(hash);
    if (!m) return null;
    let db;
    try { db = decodeURIComponent(m[1]); } catch { return null; }
    return isDatabase(db) ? { db, id: m[2] } : null;
  }

  const SETUP = 'wca-live-setup';
  /** One text for a friend who may use the same database */
  const setupText = ({ db, code }) => `${SETUP} ${db} ${code}`;

  /**
   * Understands a setup text, a Firebase config or just the address of the database.
   * A `code` is only returned if there is one in the text.
   */
  function parseSetup(text) {
    const shared = new RegExp(`${SETUP}\\s+(\\S+)\\s+([\\w-]{24})(?![\\w-])`).exec(text);
    if (shared && isDatabase(shared[1])) return { db: shared[1], code: shared[2] };
    if (isDatabase(text.trim())) return { db: text.trim() };
    const host = HOST.exec(text.toLowerCase());
    if (host) return { db: host[0] };
    throw new Error(/apiKey|projectId|firebaseapp/.test(text)
      ? 'This config has no “databaseURL”, so it was probably copied before the database existed. Create the Realtime Database in the Firebase console (menu “Databases & Storage”, “Realtime Database”), then paste the address that is shown above its data. It ends in firebasedatabase.app or firebaseio.com.'
      : 'No address of a Firebase Realtime Database was found in this text. It ends in firebasedatabase.app or firebaseio.com.');
  }

  const newCode = () => random(24);

  /** The access rules for the owner of the database to paste into Firebase */
  function rules(code) {
    const no = { '.validate': false };
    const id = '[a-z][a-z0-9][a-z0-9]';
    const text = (length) => ({ '.validate': `newData.isString() && newData.val().length <= ${length}` });
    const number = { '.validate': 'newData.isNumber()' }, yes = { '.validate': 'newData.isBoolean()' };
    const ref = { '.validate': `newData.isString() && newData.val().matches(/^${id}$/)` };
    // A validate rule on $id itself would not be enough: it has to hold for the name of the entry.
    const named = (fields) => ({ '.validate': `$key.matches(/^${id}$/)`, ...fields, $other: no });
    const row = { day: ref, room: ref, pos: number };
    for (const [f, v] of Object.entries(E.newRow('3x3'))) row[f] = f === 'title' ? text(200) : v === null && f !== 'earliest' ? number : text(40);
    const log = {
      '.write': "newData.exists() && (!data.exists() || data.child('t').val() < now - 600000) && newData.parent().parent().parent().child('live').child($id).child('v').isNumber()",
      '.validate': "$entry.matches(/^e[0-9][0-9][0-9]$/) && newData.hasChildren(['n', 't', 'by', 'c'])",
      n: number, t: { '.validate': 'newData.val() === now' }, to: number, c: text(CHANGE_SIZE),
      by: { '.validate': 'newData.isString() && newData.val().length > 0 && newData.val().length <= 40' },
      $other: no,
    };
    const codeOf = "newData.parent().parent().child('codes').child($id).val()";
    const ended = `!newData.exists() && ${codeOf} === '${code}:end'`;
    return JSON.stringify({
      rules: {
        codes: { $id: { '.write': `newData.val() === '${code}' || newData.val() === '${code}:end'` } },
        live: {
          $id: {
            '.read': true,
            '.write': `newData.child('v').isNumber() ? (data.exists() || ${codeOf} === '${code}') : (${ended})`,
            v: number, n: number, name: text(200), startDate: text(10), fixedSeating: yes, extraTime: number, settings: text(4000),
            seen: { $key: { '.validate': `$key.matches(/^${id}$/) && newData.isNumber()` } },
            rooms: { $key: named({ pos: number, name: text(200), timers: number, stages: number }) },
            days: { $key: named({ pos: number, start: { $room: { '.validate': `$room.matches(/^${id}$/) && newData.isString() && newData.val().length <= 5` } } }) },
            rows: { $key: named(row) },
            $other: no,
          },
        },
        log: { $id: { '.read': true, '.write': ended, $entry: log } },
      },
    }, null, 2);
  }

  // ---- starting and ending ------------------------------------------------------------------

  class Refused extends Error {}

  async function send(db, path, patch) {
    const res = await fetch(address(db, path), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    if (res.ok) return;
    let reason = '';
    try { reason = (await res.json()).error; } catch { /* no details */ }
    const error = res.status >= 500 || res.status === 429 ? Error : Refused; // the first kind is worth another try
    throw new error(reason || `The database answered with error ${res.status}`);
  }

  /** Makes the reasons understandable for whoever set up the database */
  async function asOrganiser(action) {
    try { return await action(); } catch (e) {
      if (!(e instanceof Refused)) throw new Error('The database cannot be reached. Check the internet connection and the address in the live editing setup.');
      if (/permission/i.test(e.message)) throw new Error('The database refused this. Check that the access rules from the live editing setup are published in Firebase, with the current organiser code. New rules can take a few minutes to work.');
      throw new Error(`The database refused this: ${e.message}`);
    }
  }

  async function start({ db, code }, flat, by) {
    const id = random(22);
    const patch = { [`codes/${id}`]: code, [`live/${id}/v`]: FORMAT, [`live/${id}/n`]: 0, [`log/${id}/${entryKey(0)}`]: entry(0, by, {}) };
    for (const [path, v] of Object.entries(flat)) patch[`live/${id}/${path}`] = v;
    await asOrganiser(() => send(db, '', patch));
    return { db, id };
  }

  const end = ({ code }, { db, id }) => asOrganiser(() => send(db, '', { [`codes/${id}`]: `${code}:end`, [`live/${id}`]: null, [`log/${id}`]: null }));

  /** Starts and ends an empty schedule, to see whether address, rules and code fit together */
  async function test(setup) {
    await end(setup, await start(setup, F.flatten(E.newCompetition()), 'Test'));
  }

  // ---- taking part ---------------------------------------------------------------------------

  /**
   * The connection to one schedule. Calls
   *   on.data(flat)        whenever the schedule is different from before
   *   on.state(text)       'connecting', 'live', 'sending' or 'offline'
   *   on.refused(message)  if a change was not accepted; on.data follows with the state without it
   *   on.gone(message)     if there is no such schedule (any more); the connection is closed then
   *
   * `shadow` is what the database has told us. Own changes are laid over it until they come back
   * from there: with each change we write a number to seen/<client>, and as soon as we read it, the
   * change is part of `shadow`. So a change of somebody else never shows our old values for a moment.
   */
  class Session {
    constructor(target, on) {
      Object.assign(this, { target, on, shadow: {}, loaded: false, sent: [], outbox: {}, about: {}, busy: false, closed: false, number: 0, count: 0, client: F.newId() });
      this.wake = () => this.connect();
      if (root.addEventListener) root.addEventListener('online', this.wake);
      this.connect();
    }

    close() {
      this.closed = true;
      if (root.removeEventListener) root.removeEventListener('online', this.wake);
      this.hangUp();
      clearTimeout(this.retrySend);
    }

    hangUp() {
      if (this.source) this.source.close();
      this.source = null;
      clearTimeout(this.watchdog);
      clearTimeout(this.retryConnect);
    }

    connect() {
      if (this.closed) return;
      this.hangUp();
      this.connected = false;
      this.report();
      const source = this.source = new EventSource(address(this.target.db, `live/${this.target.id}`));
      // The server says "keep-alive" every 30 seconds. Silence means that the connection is dead,
      // for example after the computer was asleep.
      const alive = () => {
        clearTimeout(this.watchdog);
        this.watchdog = setTimeout(() => this.connect(), 75000);
      };
      const listen = (type, action) => source.addEventListener(type, (e) => { if (source === this.source) { alive(); action(e); } });
      alive();
      listen('keep-alive', () => {});
      listen('put', (e) => { const { path, data } = JSON.parse(e.data); this.receive([[path, data]]); });
      listen('patch', (e) => { const { path, data } = JSON.parse(e.data); this.receive(Object.entries(data).map(([p, v]) => [`${path}/${p}`, v])); });
      listen('cancel', () => this.gone('You no longer have access to this schedule.'));
      source.addEventListener('error', () => {
        if (source !== this.source) return;
        this.connected = false;
        this.report();
        // The browser tries again by itself, unless the server has answered with an error.
        if (source.readyState === 2) this.diagnose();
      });
    }

    async diagnose() {
      this.hangUp();
      try {
        const res = await fetch(address(this.target.db, `live/${this.target.id}/v`));
        if (this.closed) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) return this.gone('The database does not allow to open this schedule. Its owner may have changed or removed it.');
      } catch { /* not reachable: try again */ }
      if (!this.closed && !this.source) this.retryConnect = setTimeout(() => this.connect(), 4000);
    }

    receive(changes) {
      const old = this.loaded ? this.view() : null;
      for (const [path, data] of changes) {
        const at = path.split('/').filter(Boolean).join('/');
        for (const p of Object.keys(this.shadow)) if (!at || p === at || p.startsWith(at + '/')) delete this.shadow[p];
        const put = (p, v) => {
          if (v === null || v === undefined) return;
          if (typeof v === 'object') for (const [k, x] of Object.entries(v)) put(p ? `${p}/${k}` : k, x);
          else this.shadow[p] = v;
        };
        put(at, data);
      }
      if (!('v' in this.shadow)) return this.gone(this.loaded ? 'This live schedule was ended by its organiser.' : 'This live schedule does not exist (any more).');
      if (this.shadow.v > FORMAT) return this.gone('This live schedule was made with a newer version of the planner. Reload the page, or get the current version.');
      this.connected = this.loaded = true;
      const seen = this.shadow[`seen/${this.client}`] || 0;
      this.sent = this.sent.filter((s) => s.number > seen);
      const now = this.view();
      if (!old || F.diff(old, now)) this.on.data(now);
      this.report();
      this.flush();
    }

    /** The schedule as it is in the database */
    stored() {
      return Object.fromEntries(Object.entries(this.shadow).filter(([p]) => p !== 'v' && p !== 'n' && !p.startsWith('seen/')));
    }

    /** The same with our own changes that are still on their way */
    view() {
      let flat = this.stored();
      for (const s of this.sent) flat = F.apply(flat, s.patch);
      return F.apply(flat, this.outbox);
    }

    unsent() { return this.busy || Object.keys(this.outbox).length > 0; }

    report() { this.on.state(!this.connected ? (this.loaded ? 'offline' : 'connecting') : this.unsent() ? 'sending' : 'live'); }

    /** `about`: { by } and, if this restores an older version, { to } */
    send(patch, about) {
      Object.assign(this.outbox, patch);
      Object.assign(this.about, about);
      this.report();
      this.flush();
    }

    /** One message at a time, so that changes arrive in order. What is added meanwhile goes into the next one. */
    async flush() {
      if (this.busy || this.closed || !this.connected || !Object.keys(this.outbox).length) return;
      const { outbox: patch, about } = this;
      this.outbox = {};
      this.about = {};
      const before = this.view(), change = F.diff(before, F.apply(before, patch));
      if (!change) return this.report(); // somebody else has done the same
      const message = { patch, number: this.number = Math.max(this.number + 1, Date.now()) };
      const n = this.count = Math.max(this.count, this.shadow.n || 0) + 1;
      this.sent.push(message);
      this.busy = true;
      let again = null, refused = null;
      try {
        const { db, id } = this.target, live = { ...patch, v: FORMAT, n, [`seen/${this.client}`]: message.number };
        const log = entry(n, about.by, change, about.to);
        if (log.c.length > CHANGE_SIZE) throw new Refused('Too much was changed at once.');
        await send(db, '', {
          ...Object.fromEntries(Object.entries(live).map(([p, v]) => [`live/${id}/${p}`, v])), [`log/${id}/${entryKey(n)}`]: log,
        });
      } catch (e) {
        this.sent = this.sent.filter((s) => s !== message);
        const last = e instanceof Refused ? await this.lastNumber() : 0, taken = last >= n;
        if (e instanceof Refused && !taken) refused = e.message;
        else {
          if (taken) this.count = last;
          this.outbox = { ...patch, ...this.outbox };
          this.about = { ...about, ...this.about };
          again = taken ? 0 : 3000;
        }
      }
      this.busy = false;
      if (this.closed) return;
      if (refused !== null) {
        this.on.refused(refused);
        this.on.data(this.view());
      }
      this.report();
      clearTimeout(this.retrySend);
      if (again !== null) this.retrySend = setTimeout(() => this.flush(), again);
      else this.flush();
    }

    async lastNumber() {
      try { return await (await fetch(address(this.target.db, `live/${this.target.id}/n`))).json() || 0; } catch { return 0; }
    }

    /** { log, now } for History.versions */
    async history() {
      const now = this.stored(); // first, so that the log has everything that is in it
      const res = await fetch(address(this.target.db, `log/${this.target.id}`));
      if (!res.ok) throw new Error(`The database answered with error ${res.status}`);
      return { log: await res.json(), now };
    }

    gone(message) {
      if (this.closed) return;
      this.close();
      this.on.gone(message);
    }
  }

  const join = (target, on) => new Session(target, on);

  root.Live = { link, parseLink, setupText, parseSetup, newCode, rules, start, end, test, join };
})(typeof globalThis !== 'undefined' ? globalThis : this);
