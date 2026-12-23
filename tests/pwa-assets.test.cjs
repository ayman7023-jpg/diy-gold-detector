const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const www = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(www, 'sw.js'), 'utf8');

function precacheEntries(source) {
  const block = source.match(/const ASSETS_TO_CACHE = \[([\s\S]*?)\];/);
  assert.ok(block, 'service worker must define ASSETS_TO_CACHE');
  return Array.from(block[1].matchAll(/['"]([^'"]+)['"]/g), (match) => match[1]);
}

test('all local JavaScript and CSS used by the detector page are install-precached', () => {
  const referenced = Array.from(
    html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g),
    (match) => match[1]
  ).filter((value) => !/^https?:/i.test(value));
  const cached = new Set(precacheEntries(sw));

  for (const asset of referenced) {
    const normalized = './' + asset.replace(/^\.\//, '');
    assert.ok(cached.has(normalized), 'missing install precache entry for ' + asset);
  }
});

test('the PWA cache version changes with the rebuilt app asset set', () => {
  assert.match(sw, /diy-gold-detector-raw-v8/);
});

test('the new 3D renderer and app stylesheet are precached', () => {
  const cached = new Set(precacheEntries(sw));
  assert.ok(cached.has('./detector-3d.js'));
  assert.ok(cached.has('./app.css'));
});
