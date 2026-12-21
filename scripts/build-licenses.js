#!/usr/bin/env node
'use strict';

// Writes public/licenses.html, which the display's footer links to: the notices
// of what the game ships on the web, laid out like the TV apps' licenses screen.
// Each text stays beside the thing it covers. The page needs no script and only
// the font, so AirConsole's ZIP can carry it as it is.

const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8').trim();

// native/scripts/build-web.sh puts each library's name above its text.
const [, ...parts] = read('display/engine-licenses.txt').split(/(?:^|\n\n)(double-conversion|Emscripten|musl)\n\n/);
const engine = {};
for (let i = 0; i < parts.length; i += 2) engine[parts[i]] = parts[i + 1].trim();

const ENTRIES = [
  ['Lunar Joyride', 'FoxSynergy', 'CC BY 3.0', read('shared/music/LICENSE.txt')],
  ['Outfit', 'The Outfit Project Authors', 'SIL Open Font License 1.1', read('shared/fonts/OFL-Outfit.txt')],
  ['double-conversion', 'The V8 project authors', 'BSD-3-Clause', engine['double-conversion']],
  ['Emscripten', 'The Emscripten authors', 'MIT', engine.Emscripten],
  ['musl', 'Rich Felker, et al.', 'MIT', engine.musl],
  ['QR Code Generator', 'Kazuhiko Arase', 'MIT', read('shared/qrcode-generator-LICENSE.txt')],
];

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const linked = (s) => escape(s).replace(/https?:\/\/[^\s)&]*[^\s)&.,]/g, '<a href="$&" target="_blank" rel="noopener">$&</a>');

const rows = ENTRIES.map(([name, author, license, text], i) => {
  if (!text) throw new Error('build-licenses: no text for ' + name);
  return `  <details${i ? '' : ' open'}>
    <summary><span class="name">${name}<small>${author}</small></span><span class="license">${license}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="m4.5 8.5 7.5 7 7.5-7"/></svg></summary>
    <pre>${linked(text)}</pre>
  </details>`;
}).join('\n');

fs.writeFileSync(path.join(PUBLIC, 'licenses.html'), `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#141C33">
<title>Licenses · HexStacker Party</title>
<style>
/* The tokens of shared/theme.css this page needs. */
@font-face { font-family: Outfit; font-weight: 100 900; font-display: swap; src: url(shared/fonts/Outfit.woff2) format('woff2-variations'); }
* { box-sizing: border-box; }
html { background: #141C33; color: #FFF5DF; font-family: Outfit, system-ui, -apple-system, sans-serif; }
body { max-width: 880px; margin: 0 auto; padding: clamp(24px, 6vh, 64px) 20px; }
h1 { margin: 0 0 24px; font-size: clamp(2rem, 5vw, 2.75rem); font-weight: 800; }
details { margin-bottom: 12px; border-radius: 20px; background: #233050; }
summary { display: flex; align-items: center; gap: 16px; padding: 16px 20px; border-radius: 20px; cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid #FF8C42; outline-offset: 2px; }
@media (hover: hover) { summary:hover { background: #344667; } }
.name { flex: 1; min-width: 0; font-size: 1.2rem; font-weight: 700; }
small { display: block; margin-top: 2px; color: #B7C4DF; font-size: .9rem; font-weight: 500; }
.license { padding: 6px 12px; border-radius: 99px; background: rgba(9, 15, 32, .45); color: #B7C4DF; font-size: .85rem; font-weight: 550; text-align: center; }
svg { flex: none; width: 18px; height: 18px; color: #B7C4DF; }
[open] svg { transform: rotate(180deg); }
pre { margin: 0; padding: 4px 20px 20px; color: #B7C4DF; font: 13px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
a { color: #FFF5DF; }
</style>
</head>
<body>
<main>
  <h1>Licenses</h1>
${rows}
</main>
</body>
</html>
`);
