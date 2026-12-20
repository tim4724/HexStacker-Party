'use strict';

// Android TV <-> web i18n lockstep guard.
//
// The TV's res/values*/strings.xml are hand-copied from public/shared/i18n.js
// (the source of truth; see values/strings.xml's own header). Nothing links them
// mechanically, so a copy tweak or a new locale on the web would drift silently.
// This test re-derives every translatable Android string from LOCALES and fails
// on any mismatch — the same role tests/room-snapshot.test.js's lockstep guard
// plays for hand-mirrored code fragments.
//
// Deliberately NOT codegen: strings.xml stays a reviewable source file (and
// Android Studio builds keep working without Node); this gate just makes the
// mirror impossible to break unnoticed.
//
// Also gates the byte-identity of the music asset (res/raw <- public/shared).
// The Outfit instances in res/font are gated by scripts/gen-outfit-statics.sh --check.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { LOCALES, setLocale, t } = require('../public/shared/i18n.js');

const ROOT = path.join(__dirname, '..');
const RES = path.join(ROOT, 'android', 'tv', 'src', 'main', 'res');

// Android resource name -> i18n.js key, where the names differ.
const KEY_MAP = {
  double_clear: 'double',
  triple_clear: 'triple',
};

// Web {placeholder} templates -> the Android positional arg used in strings.xml.
// Single-arg strings use %1$d/%1$s; attempt_n_of_m is the one two-arg string
// ({attempt} first, {max} second).
function normalizeWebValue(v) {
  return v
    .replace(/\{(count|n|level|attempt)\}/g, '%1$d')
    .replace(/\{max\}/g, '%2$d')
    .replace(/\{name\}/g, '%1$s');
}

function unescapeAndroid(v) {
  return v
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// Minimal parser for this repo's strings.xml shape (flat <string>/<plurals>).
function parseStringsXml(file) {
  const xml = fs.readFileSync(file, 'utf8');
  const strings = new Map();
  const plurals = new Map();
  const stringRe = /<string\s+name="([^"]+)"([^>]*)>([\s\S]*?)<\/string>/g;
  for (const m of xml.matchAll(stringRe)) {
    if (m[2].includes('translatable="false"')) continue;
    strings.set(m[1], unescapeAndroid(m[3]));
  }
  const pluralsRe = /<plurals\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/plurals>/g;
  const itemRe = /<item\s+quantity="([^"]+)"\s*>([\s\S]*?)<\/item>/g;
  for (const m of xml.matchAll(pluralsRe)) {
    const items = new Map();
    for (const im of m[2].matchAll(itemRe)) items.set(im[1], unescapeAndroid(im[2]));
    plurals.set(m[1], items);
  }
  return { strings, plurals };
}

// values -> en, values-de -> de, ... Only dirs that carry a strings.xml.
function localeDirs() {
  return fs
    .readdirSync(RES)
    .filter((d) => d === 'values' || /^values-[a-z]{2}$/.test(d))
    .filter((d) => fs.existsSync(path.join(RES, d, 'strings.xml')))
    .map((d) => ({ dir: d, locale: d === 'values' ? 'en' : d.slice('values-'.length) }));
}

// The web's t() falls back to en for keys a locale omits; the Android files bake
// that fallback in, so expected = locale value ?? en value.
function webValue(locale, key) {
  const loc = LOCALES[locale] || {};
  return loc[key] !== undefined ? loc[key] : LOCALES.en[key];
}

test('every Android TV locale file mirrors public/shared/i18n.js', () => {
  const dirs = localeDirs();
  assert.ok(dirs.length >= 11, `expected the default + 10 locale dirs, found ${dirs.length}`);

  const problems = [];
  for (const { dir, locale } of dirs) {
    assert.ok(LOCALES[locale] || locale === 'en', `${dir}: no LOCALES['${locale}'] on the web`);
    const { strings, plurals } = parseStringsXml(path.join(RES, dir, 'strings.xml'));

    for (const [name, androidValue] of strings) {
      const key = KEY_MAP[name] || name;
      const web = webValue(locale, key);
      if (web === undefined) {
        problems.push(`${dir}/${name}: no i18n.js key '${key}' (update KEY_MAP or i18n.js)`);
        continue;
      }
      if (typeof web !== 'string') {
        problems.push(`${dir}/${name}: i18n.js '${key}' is a plural object but Android uses <string>`);
        continue;
      }
      const expected = normalizeWebValue(web);
      if (androidValue !== expected) {
        problems.push(`${dir}/${name}: '${androidValue}' != web '${expected}'`);
      }
    }

    for (const [name, items] of plurals) {
      const key = KEY_MAP[name] || name;
      const web = webValue(locale, key);
      if (typeof web !== 'object' || web === null) {
        problems.push(`${dir}/${name}: i18n.js '${key}' is not a plural object`);
        continue;
      }
      for (const [quantity, androidValue] of items) {
        // The web plural table may omit a CLDR category the locale doesn't
        // distinguish; Android files only carry categories the web has.
        const webForm = web[quantity] !== undefined ? web[quantity] : web.other;
        if (webForm === undefined) {
          problems.push(`${dir}/${name}[${quantity}]: no web plural form`);
          continue;
        }
        const expected = normalizeWebValue(webForm);
        if (androidValue !== expected) {
          problems.push(`${dir}/${name}[${quantity}]: '${androidValue}' != web '${expected}'`);
        }
      }
    }
  }

  assert.deepStrictEqual(problems, [], `Android strings drifted from i18n.js:\n${problems.join('\n')}`);
});

const TV_SRC = path.join(ROOT, 'android', 'tv', 'src', 'main', 'java', 'com', 'hexstacker', 'tv');

function kotlinSources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return kotlinSources(p);
    return e.name.endsWith('.kt') ? [{ file: e.name, text: fs.readFileSync(p, 'utf8') }] : [];
  });
}

// Names the sources under `dir` read as R.string.<name> / R.plurals.<name>.
function renderedNames(dir) {
  const names = new Set();
  for (const { text } of kotlinSources(dir)) {
    for (const m of text.matchAll(/\bR\.(?:string|plurals)\.(\w+)/g)) names.add(m[1]);
  }
  return names;
}

// A string the app stopped rendering must leave the catalogue, and a new one must
// arrive in every language: Android falls back to English silently otherwise.
test('every Android TV locale carries exactly the strings the app renders', () => {
  const rendered = renderedNames(TV_SRC);
  const names = (dir) => {
    const { strings, plurals } = parseStringsXml(path.join(RES, dir, 'strings.xml'));
    return [...strings.keys(), ...plurals.keys()].sort();
  };
  const base = names('values');
  assert.deepStrictEqual(base.filter((n) => !rendered.has(n)), [], 'values/strings.xml carries strings no Kotlin source renders');
  for (const { dir } of localeDirs()) {
    assert.deepStrictEqual(names(dir), base, `${dir}/strings.xml does not carry the same strings as values/`);
  }
});

// The web recases some labels for display (webLabels in i18n.js) and the chrome
// mirrors that with two tables in ui/WebLabels.kt, applied by webLabel(). They must
// turn every catalogue string the chrome renders into the text the web display shows.
test('the chrome shows every label the way the web display does', () => {
  const ui = path.join(TV_SRC, 'ui');
  const tables = kotlinSources(ui).find((f) => f.file === 'WebLabels.kt').text;
  const sentenceCased = new Set(
    [...tables.match(/SENTENCE_CASED = setOf\(([^)]*)\)/)[1].matchAll(/R\.string\.(\w+)/g)].map((m) => m[1]));
  const enLabels = new Map(
    [...tables.match(/EN_LABELS = mapOf\(([^)]*)\)/)[1].matchAll(/"([^"]*)" to "([^"]*)"/g)].map((m) => [m[1], m[2]]));

  const chromeNames = renderedNames(ui);
  const problems = [];
  const recased = new Set();
  for (const { dir, locale } of localeDirs()) {
    setLocale(locale);
    const { strings } = parseStringsXml(path.join(RES, dir, 'strings.xml'));
    for (const [name, value] of strings) {
      if (!chromeNames.has(name)) continue;
      const web = normalizeWebValue(t(KEY_MAP[name] || name));
      if (web !== value) recased.add(name);
      const shown = sentenceCased.has(name)
        ? value[0] + value.slice(1).toLocaleLowerCase(locale)
        : enLabels.get(value) ?? value;
      if (shown !== web) problems.push(`${dir}/${name}: the chrome shows '${shown}', the web '${web}'`);
    }
  }
  setLocale('en');
  for (const { file, text } of kotlinSources(ui)) {
    if (file === 'WebLabels.kt') continue;
    for (const m of text.matchAll(/(webLabel\()?R\.string\.(\w+)/g)) {
      if (recased.has(m[2]) && !m[1]) problems.push(`${file}: ${m[2]} is recased on the web, read it with webLabel()`);
    }
  }
  assert.deepStrictEqual(problems, []);
});

test('Android music asset is byte-identical to the web track', () => {
  const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const webTrack = path.join(ROOT, 'public', 'shared', 'music', 'lunar-joyride.mp3');
  const tvTrack = path.join(ROOT, 'android', 'tv', 'src', 'main', 'res', 'raw', 'lunar_joyride.mp3');
  assert.strictEqual(sha(tvTrack), sha(webTrack), 'res/raw/lunar_joyride.mp3 drifted from public/shared/music/lunar-joyride.mp3');
});
