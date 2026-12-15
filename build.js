// Puts src/ together into one HTML file. Run with: node build.js
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');

// Replacement functions are used because "$" has a special meaning in replacement strings.
const html = read('index.html')
  .replace(/<link rel="stylesheet" href="(.+?)">/g, (_, f) => `<style>\n${read(f)}</style>`)
  .replace(/<script src="(.+?)"><\/script>/g, (_, f) => {
    const js = read(f);
    if (/<\/script/i.test(js)) throw new Error(`${f} contains "</script"`);
    return `<script>\n${js}</script>`;
  });

const out = path.join(__dirname, 'WCA Schedule Planner.html');
fs.writeFileSync(out, html);
console.log(`${out} (${Math.round(html.length / 1024)} kB)`);
