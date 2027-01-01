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
  assert.match(sw, /diy-gold-detector-raw-v30/);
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
  assert.match(sw, /diy-gold-detector-raw-v24/);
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

test('optical HUD is independent and ships three lightweight layouts with shared DSP controls', () => {
  const opticalHtml = fs.readFileSync(path.join(www, 'optical.html'), 'utf8');
  const hud = fs.readFileSync(path.join(www, 'optical-hud.js'), 'utf8');
  const audio = fs.readFileSync(path.join(www, 'optical-audio.js'), 'utf8');
  const dsp = fs.readFileSync(path.join(www, 'optical-dsp-worker.js'), 'utf8');
  const css = fs.readFileSync(path.join(www, 'optical-page.css'), 'utf8');
  const cached = new Set(precacheEntries(sw));
  for (const asset of ['./optical.html', './optical-page.css', './optical-hud.js', './optical-audio.js', './optical-dsp-worker.js', './audio-engine.js']) {
    assert.ok(cached.has(asset), 'missing HUD precache asset: ' + asset);
  }
  assert.match(html, /href="optical\.html"/);
  for (const layout of ['architect', 'radar', 'terrain']) assert.ok(opticalHtml.includes('data-layout="' + layout + '"'));
  for (const id of ['hudCameraToggle', 'hudInvert', 'hudTolerance', 'hudSensitivity', 'hudAudioSource']) assert.ok(opticalHtml.includes('id="' + id + '"'));
  assert.ok(opticalHtml.includes('id="hudAlertToggle"'));
  assert.ok(opticalHtml.includes('id="hudCurrentOverlay"'));
  assert.ok(opticalHtml.indexOf('id="hudSensitivity"') < opticalHtml.indexOf('id="hudAlertToggle"'));
  assert.ok(opticalHtml.indexOf('id="hudTolerance"') < opticalHtml.indexOf('id="hudAlertToggle"'));
  assert.match(hud, /function playAlert\(kind\)/);
  assert.match(hud, /if\(a<=t\)\{s\.kind='balanced'/);
  assert.match(hud, /s\.kind!==s\.lastAlertKind/);
  assert.match(hud, /التنبيه الصوتي: مفعّل/);
  assert.match(hud, /tones=kind==='precious'/);
  for (const id of ['hudToleranceMinus','hudTolerancePlus','hudSensitivityMinus','hudSensitivityPlus']) assert.ok(opticalHtml.includes('id="' + id + '"'));
  assert.match(opticalHtml, /0 Hz = أقصى حساسية/);
  assert.match(hud, /function label\(\)/);
  assert.match(hud, /معدن ثمين/);
  assert.match(hud, /معدن حديدي/);
  assert.match(css, /\.hud-step-btn/);
  assert.ok(hud.includes('function drawArchitect'));
  assert.ok(hud.includes('function drawRadar'));
  assert.ok(hud.includes('function drawTerrain'));
  assert.ok(hud.includes('requestAnimationFrame'));
  assert.ok(audio.includes("autoGainControl:mode==='mic'"));
  assert.ok(audio.includes("gain.gain.value=mode==='mic'?15.85:1"));
  assert.ok(audio.includes('isBluetoothLabel'));
  assert.ok(audio.includes('outputMute.gain.value=0'));
  assert.ok(dsp.includes("importScripts('./audio-engine.js')"));
  assert.ok(css.includes('rgba(9,20,31,.96)'));
  assert.doesNotMatch(css, /backdrop-filter\s*:/i);
  assert.doesNotMatch(opticalHtml, /app\.js|detector-3d\.js|optical-camera\.js/);
  assert.doesNotMatch(hud, /WebGL|THREE\.js/);
  assert.doesNotMatch(fs.readFileSync(path.join(www, 'app.js'), 'utf8'), /hud-audio|hudCameraToggle/);
});


test('three additional optical systems are selectable and use shared tolerance/sensitivity state', () => {
  const opticalHtml = fs.readFileSync(path.join(www, 'optical.html'), 'utf8');
  const hud = fs.readFileSync(path.join(www, 'optical-hud.js'), 'utf8');
  const css = fs.readFileSync(path.join(www, 'optical-page.css'), 'utf8');
  const swSource = fs.readFileSync(path.join(www, 'sw.js'), 'utf8');
  for (const layout of ['waterfall', 'phase', 'pinpoint']) assert.ok(opticalHtml.includes('data-layout="' + layout + '"'));
  assert.match(hud, /function drawWaterfall/);
  assert.match(hud, /function drawPhase/);
  assert.match(hud, /function drawPinpoint/);
  assert.match(hud, /s\.phasePoints\.length>30/);
  assert.match(hud, /s\.history\.push/);
  assert.match(hud, /s\.stability=clamp/);
  assert.match(hud, /s\.peakHold/);
  assert.match(hud, /Math\.abs\(s\.slope\)<1\.5/);
  assert.match(opticalHtml, /min="0" max="200"/);
  assert.match(css, /\.hud-layout-btn\.new-system/);
  assert.match(swSource, /diy-gold-detector-raw-v24/);
});


test('optical audio alert is shared by all layouts, respects tolerance, and rearms after signal loss', () => {
  const hud = fs.readFileSync(path.join(www, 'optical-hud.js'), 'utf8');
  const opticalHtml = fs.readFileSync(path.join(www, 'optical.html'), 'utf8');
  assert.match(opticalHtml, /id="hudAlertToggle"/);
  assert.match(hud, /if\(a<=t\)\{s\.kind='balanced'/);
  assert.match(hud, /if\(s\.kind!==s\.lastAlertKind\)\{s\.lastAlertKind=s\.kind;if\(s\.kind!=='balanced'\)playAlert\(s\.kind\);\}/);
  assert.match(hud, /tones=kind==='precious'/);
  assert.match(hud, /s\.lastAlertKind='balanced';\$\('hudSignalState'\)\.textContent='إشارة غير موثوقة'/);
  assert.match(hud, /if\(!d\.running\)\{s\.current=null;s\.delta=null;s\.kind='balanced'/);
  assert.match(hud, /if\(s\.kind!=='balanced'\)playAlert\(s\.kind\)/);
  assert.match(hud, /function setLayout\(layout\)/);
});


test('optical systems 04-06 use transparent history traces, phase tail, and separated pinpoint controls', () => {
 const hud=fs.readFileSync(path.join(www,'optical-hud.js'),'utf8');
 const waterfall=hud.slice(hud.indexOf('function drawWaterfall('),hud.indexOf('function drawPhase('));
 const phase=hud.slice(hud.indexOf('function drawPhase('),hud.indexOf('function drawPinpoint('));
 const pinpoint=hud.slice(hud.indexOf('function drawPinpoint('),hud.indexOf('function drawArchitect('));
 assert.match(waterfall,/drawImage\(waterfallBuffer,-2,0\)/);
 assert.match(waterfall,/rgba\(10,14,18,\.045\)/);
 assert.match(waterfall,/quadraticCurveTo/);
 assert.match(waterfall,/peak\.x,peak\.y-14/);
 assert.match(phase,/s\.phasePoints/);
 assert.match(phase,/globalAlpha=alpha/);
 assert.match(phase,/Math\.round\(s\.stability\)/);
 assert.doesNotMatch(phase,/lineTo\(cx\+r,cy\)/);
 assert.match(pinpoint,/barW=Math\.max\(8,w\*\.022\)/);
 assert.match(pinpoint,/PEAK/);
 assert.match(pinpoint,/py=h\*\.70/);
 assert.match(pinpoint,/gy=h\*\.85/);
 assert.match(hud,/requestAnimationFrame\(frame\)/);
});


test('phase display renders a continuously growing metallic 3D form inside a fixed transparent cube', () => {
 const hud=fs.readFileSync(path.join(www,'optical-hud.js'),'utf8');
 const phase=hud.slice(hud.indexOf('function drawPhase('),hud.indexOf('function drawPinpoint('));
 assert.match(phase,/pv\.level\+=\(target-pv\.level\)/);
 assert.match(phase,/const radius=box\*\(\.025\+\.70\*ease\)/);
 assert.match(phase,/const rings=5,sectors=12/);
 assert.match(phase,/function drawPhaseScene/);
 assert.match(phase,/function drawPhase\\(c,w,h,now\\)/);
 assert.match(phase,/now-phaseCacheAt>=50/);
 assert.match(phase,/c\\.drawImage\\(phaseCache,0,0,w,h\\)/);
 assert.match(phase,/rgba\(151,207,220,\.52\)/);
 assert.match(hud,/function frame\(now\)/);
});
