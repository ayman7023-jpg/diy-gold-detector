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
  assert.match(sw, /diy-gold-detector-raw-v17/);
});

test('the new 3D renderer and app stylesheet are precached', () => {
  const cached = new Set(precacheEntries(sw));
  assert.ok(cached.has('./detector-3d.js'));
  assert.ok(cached.has('./app.css'));
  assert.match(html, /إنتاج قناة DIY METAL Detector/);
  assert.match(html, /https:\/\/youtube\.com\/@ayman-2021\?si=3MK_GdI7QCB6OCn/);
  assert.doesNotMatch(html, /environmentToggleBtn|environmentStatus|بيئة التردد/);
  assert.match(html, /id="indicatorClassification"/);
  assert.match(html, /id="cameraClassification"/);
  const app = fs.readFileSync(path.join(www, 'app.js'), 'utf8');
  assert.match(app, /updateMetalClassification\(signedDiff, isBalanced\)/);
  assert.match(app, /signedDiff > 0 \? 'معدن ثمين' : 'معدن حديدي'/);
  assert.match(app, /Math\.abs\(diff\) <= state\.toleranceHz/);
});


test('3D response renderer defines seven progressive geometry stages and hides the core at balance', () => {
  const renderer = fs.readFileSync(path.join(www, 'detector-3d.js'), 'utf8');
  assert.match(renderer, /stageMeshes=\[makeParticles\(\),makePanels\(3,5,false\),makePanels\(4,7,false\),makePanels\(5,9,false\),makePanels\(6,10,true\),makePanels\(7,12,true\),makePanels\(9,14,true\)\]/);
  assert.match(renderer, /this\.targetGrowth=0;this\.targetStage=0/);
  assert.match(renderer, /scales=\[\.14,\.27,\.40,\.54,\.68,\.83,1\.0\]/);
  assert.match(renderer, /gl\.drawArrays\(level\.primitive,0,level\.count\)/);
});


test('Arabic voice feedback is an optional mode and keeps existing detector UI assets', () => {
  const app = fs.readFileSync(path.join(www, 'app.js'), 'utf8');
  assert.match(html, /id="feedbackMode"/);
  assert.match(html, /value="voice">النظام الصوتي/);
  assert.match(app, /speakFeedback\('precious', 'يوجد معدن ثمين'\)/);
  assert.match(app, /speakFeedback\('ferrous', 'يوجد معدن حديدي'\)/);
  assert.match(app, /'اضغط زر تعيين المرجعي'/);
  assert.match(app, /'لا توجد إشارة صالحة'/);
  assert.match(app, /utterance\.lang = 'ar'/);
  assert.match(app, /lastSpokenState === key/);
  assert.match(sw, /diy-gold-detector-raw-v17/);
});


test('Bluetooth selection uses the explicitly selected audio input and never silently falls back', () => {
  const engine = fs.readFileSync(path.join(www, 'audio-engine.js'), 'utf8');
  const app = fs.readFileSync(path.join(www, 'app.js'), 'utf8');
  assert.match(engine, /resolveBluetoothAudioInput\(preferredDeviceId = ''\)/);
  assert.match(engine, /d.deviceId === preferredDeviceId && bluetoothLabel\(d\)/);
  assert.match(engine, /deviceId: \{ exact: selectedInputId \}/);
  assert.match(engine, /تم إيقاف التحليل لمنع استخدام مايك الهاتف/);
  assert.match(engine, /!selectedInputId \|\| !actualDeviceId \|\| actualDeviceId !== selectedInputId/);
  assert.match(engine, /مصدر الصوت الذي فتحه المتصفح لا يحمل تعريف سماعة بلوتوث/);
  assert.match(engine, /addEventListener\('devicechange'/);
  assert.match(app, /البلوتوث متصل/);
  assert.match(app, /البلوتوث غير متصل/);
});

test('optical technology is hosted on a dedicated standalone page', () => {
  const optical = fs.readFileSync(path.join(www, 'optical-camera.js'), 'utf8');
  const worker = fs.readFileSync(path.join(www, 'optical-camera-worker.js'), 'utf8');
  const opticalPage = fs.readFileSync(path.join(www, 'optical-page.js'), 'utf8');
  const opticalHtml = fs.readFileSync(path.join(www, 'optical.html'), 'utf8');
  const cached = new Set(precacheEntries(sw));
  assert.ok(cached.has('./optical.html'));
  assert.ok(cached.has('./optical-page.css'));
  assert.ok(cached.has('./optical-page.js'));
  assert.ok(cached.has('./optical-camera.js'));
  assert.ok(cached.has('./optical-camera-worker.js'));
  assert.match(html, /href="optical\.html"/);
  assert.doesNotMatch(html, /id="opticalMode"/);
  assert.doesNotMatch(html, /optical-camera\.js/);
  assert.match(opticalHtml, /id="opticalMode"/);
  assert.match(opticalHtml, /id="opticalSignalGraph"/);
  assert.match(opticalHtml, /optical-camera\.js/);
  assert.match(optical, /getUserMedia/);
  assert.match(optical, /optical-visual-frame/);
  assert.match(optical, /optical-calibrated/);
  assert.match(worker, /rowProfile/);
  assert.match(worker, /periodRows/);
  assert.match(opticalPage, /optical-signal/);
  assert.match(opticalPage, /drawSignalGraph/);
  assert.doesNotMatch(fs.readFileSync(path.join(www, 'app.js'), 'utf8'), /opticalRunning|optical-mode-start/);
});
