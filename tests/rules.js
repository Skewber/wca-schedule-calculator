/*
 * Applies the access rules the way Firebase describes it, for the tests. The expressions in the
 * rules are close enough to JavaScript to simply run them. This checks the logic of the rules; it
 * does not prove that Firebase understands them in the same way.
 */
const keys = (path) => path.split('/').filter(Boolean);
const at = (tree, path) => path.reduce((n, k) => (n && typeof n === 'object' && Object.hasOwn(n, k) ? n[k] : null), tree);

class Snapshot {
  constructor(tree, path) { Object.assign(this, { tree, path }); }
  val() { const v = at(this.tree, this.path); return v !== null && typeof v === 'object' ? { ...v } : v; }
  exists() { return this.val() !== null; }
  child(p) { return new Snapshot(this.tree, [...this.path, ...keys(p)]); }
  parent() { return new Snapshot(this.tree, this.path.slice(0, -1)); }
  hasChildren(names) { return names.every((n) => this.child(n).exists()); }
  isNumber() { return typeof this.val() === 'number'; }
  isString() { return typeof this.val() === 'string'; }
  isBoolean() { return typeof this.val() === 'boolean'; }
}

function run(rule, { data, after, path, names, now }) {
  if (typeof rule === 'boolean') return rule;
  const code = rule.replace(/(newData\.val\(\)|\$\w+)\.matches\((\/.*?\/)\)/g, '($2.test($1))');
  const scope = { data: new Snapshot(data, path), newData: new Snapshot(after, path), now, ...names };
  try { return new Function(...Object.keys(scope), `return (${code});`)(...Object.values(scope)) === true; } catch { return false; }
}

/** The parts of the rules that apply on the way to `path`, from the top */
function* levels(rules, path) {
  let node = rules, names = {};
  yield { node, names, path: [] };
  for (let i = 0; i < path.length; i++) {
    const wild = Object.keys(node).find((k) => k[0] === '$');
    if (!Object.hasOwn(node, path[i]) && wild) names = { ...names, [wild]: path[i] };
    node = Object.hasOwn(node, path[i]) ? node[path[i]] : wild ? node[wild] : {};
    if (typeof node !== 'object') node = {};
    yield { node, names, path: path.slice(0, i + 1) };
  }
}

/** Removes empty objects, which the database does not keep */
function prune(node) {
  for (const [k, v] of Object.entries(node)) {
    if (v !== null && typeof v === 'object') prune(v);
    if (v === null || typeof v === 'object' && !Object.keys(v).length) delete node[k];
  }
  return node;
}

/** The data after a PATCH with { path: value }, or null if the rules refuse it */
function patched({ rules }, data, patch, now = Date.now()) {
  const after = structuredClone(data);
  for (const [path, value] of Object.entries(patch)) {
    const ks = keys(path), last = ks.pop();
    let node = after;
    for (const k of ks) node = node[k] !== null && typeof node[k] === 'object' ? node[k] : (node[k] = {});
    node[last] = JSON.parse(JSON.stringify(value), (_, v) => (v && v['.sv'] === 'timestamp' ? now : v));
  }
  prune(after);
  for (const path of Object.keys(patch).map(keys)) {
    const check = (type, l) => run(l.node[type], { data, after, now, ...l });
    if (![...levels(rules, path)].some((l) => l.node['.write'] !== undefined && check('.write', l))) return null;
    const valid = (p) => [...levels(rules, p)].every((l) => l.node['.validate'] === undefined || at(after, l.path) === null || check('.validate', l));
    const all = (p) => { const v = at(after, p); return valid(p) && (v === null || typeof v !== 'object' || Object.keys(v).every((k) => all([...p, k]))); };
    if (!all(path)) return null;
  }
  return after;
}

module.exports = { patched };
