/*
 * Live editing: several people change the same schedule at the same time. It is kept in a Firebase
 * Realtime Database that belongs to whoever started it; this file contains no address of one.
 * Only the REST interface is used (fetch and EventSource), so Google's library is not needed.
 *
 * In the database:
 *   live/<id>/...    the schedule as in flat.js, plus v (format) and seen/<client> (see Session)
 *   codes/<id>       the organiser code, needed to start or end a schedule. Nobody can read it.
 * Whoever knows an <id> can change that schedule. It is random, and ids cannot be listed.
 */
(function (root) {
  'use strict';
  const E = root.Engine, F = root.Flat;
  const FORMAT = 1;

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
    const codeOf = "newData.parent().parent().child('codes').child($id).val()";
    return JSON.stringify({
      rules: {
        codes: { $id: { '.write': `newData.val() === '${code}' || newData.val() === '${code}:end'` } },
        live: {
          $id: {
            '.read': true,
            '.write': `newData.child('v').isNumber() ? (data.exists() || ${codeOf} === '${code}') : (!newData.exists() && ${codeOf} === '${code}:end')`,
            v: number, name: text(200), startDate: text(10), fixedSeating: yes, extraTime: number, settings: text(4000),
            seen: { $key: { '.validate': `$key.matches(/^${id}$/) && newData.isNumber()` } },
            rooms: { $key: named({ pos: number, name: text(200), timers: number, stages: number }) },
            days: { $key: named({ pos: number, start: { $room: { '.validate': `$room.matches(/^${id}$/) && newData.isString() && newData.val().length <= 5` } } }) },
            rows: { $key: named(row) },
            $other: no,
          },
        },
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

  async function start({ db, code }, flat) {
    const id = random(22);
    const patch = { [`codes/${id}`]: code, [`live/${id}/v`]: FORMAT };
    for (const [path, v] of Object.entries(flat)) patch[`live/${id}/${path}`] = v;
    await asOrganiser(() => send(db, '', patch));
    return { db, id };
  }

  const end = ({ code }, { db, id }) => asOrganiser(() => send(db, '', { [`codes/${id}`]: `${code}:end`, [`live/${id}`]: null }));

  /** Starts and ends an empty schedule, to see whether address, rules and code fit together */
  async function test(setup) {
    await end(setup, await start(setup, F.flatten(E.newCompetition())));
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
      Object.assign(this, { target, on, shadow: {}, loaded: false, sent: [], outbox: {}, busy: false, closed: false, number: 0, client: F.newId() });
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

    view() {
      let flat = {};
      for (const [p, v] of Object.entries(this.shadow)) if (p !== 'v' && !p.startsWith('seen/')) flat[p] = v;
      for (const s of this.sent) flat = F.apply(flat, s.patch);
      return F.apply(flat, this.outbox);
    }

    unsent() { return this.busy || Object.keys(this.outbox).length > 0; }

    report() { this.on.state(!this.connected ? (this.loaded ? 'offline' : 'connecting') : this.unsent() ? 'sending' : 'live'); }

    send(patch) {
      Object.assign(this.outbox, patch);
      this.report();
      this.flush();
    }

    /** One message at a time, so that changes arrive in order. What is added meanwhile goes into the next one. */
    async flush() {
      if (this.busy || this.closed || !this.connected || !Object.keys(this.outbox).length) return;
      const message = { patch: this.outbox, number: this.number = Math.max(this.number + 1, Date.now()) };
      this.outbox = {};
      this.sent.push(message);
      this.busy = true;
      let again = 0, refused = null;
      try {
        await send(this.target.db, `live/${this.target.id}`, { ...message.patch, [`seen/${this.client}`]: message.number });
      } catch (e) {
        this.sent = this.sent.filter((s) => s !== message);
        if (e instanceof Refused) refused = e.message;
        else { this.outbox = { ...message.patch, ...this.outbox }; again = 3000; }
      }
      this.busy = false;
      if (this.closed) return;
      if (refused !== null) {
        this.on.refused(refused);
        this.on.data(this.view());
      }
      this.report();
      clearTimeout(this.retrySend);
      if (again) this.retrySend = setTimeout(() => this.flush(), again);
      else this.flush();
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
