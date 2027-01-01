const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAudioFrequencyEngine } = require('./helpers/load-audio-engine.cjs');
const AudioFrequencyEngine = loadAudioFrequencyEngine();

const SAMPLE_RATE = 48000;

function makeEngine(minHz = 200, maxHz = 2000) {
  const engine = new AudioFrequencyEngine();
  engine.sampleRate = SAMPLE_RATE;
  engine.nyquist = SAMPLE_RATE / 2;
  engine.setBandConfig({
    enabled: true,
    minHz,
    maxHz,
    minCycles: 3
  });
  return engine;
}

function makeTone(engine, frequency, options = {}) {
  const amplitude = options.amplitude ?? 0.7;
  const phase = options.phase ?? 0;
  const noiseAmplitude = options.noiseAmplitude ?? 0;
  const secondTone = options.secondTone ?? null;
  const length = engine.windowSize;
  const samples = new Float32Array(length);

  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    let value = amplitude * Math.sin((2 * Math.PI * frequency * t) + phase);
    if (secondTone) {
      value += secondTone.amplitude *
        Math.sin((2 * Math.PI * secondTone.frequency * t) + (secondTone.phase ?? 0));
    }
    if (noiseAmplitude) {
      // Deterministic pseudo-noise makes the test repeatable.
      const x = Math.sin((i + 1) * 12.9898 + 78.233) * 43758.5453;
      const noise = (x - Math.floor(x)) * 2 - 1;
      value += noise * noiseAmplitude;
    }
    samples[i] = value;
  }
  return samples;
}

test('live analysis cadence is bounded by a short hop in the default band', () => {
  const engine = makeEngine(20, 22000);
  assert.equal(engine.processorBufferSize, 1024);
  assert.equal(engine.hopSize, 1024);
  const tone = makeTone(engine, 1200);
  let updates = 0;
  engine.onAnalysis = () => { updates++; };
  for (let offset = 0; offset < tone.length * 3; offset += 1024) {
    engine.pushSamples(tone.subarray(offset % tone.length, Math.min(tone.length, (offset % tone.length) + 1024)));
  }
  assert.ok(updates >= 2, 'expected frequent updates as samples arrive');
});

test('low-frequency mode keeps a longer analysis window but shortens the hop', () => {
  const engine = makeEngine(1, 100);
  assert.ok(engine.windowSize >= 131072);
  assert.ok(engine.hopSize <= engine.windowSize / 32);
  assert.ok(engine.hopSize < engine.windowSize / 4);
});

test('detects a stable 500 Hz tone', () => {
  const engine = makeEngine(300, 800);
  const result = engine.analyzeSamples(makeTone(engine, 500));

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(Math.abs(result.frequency - 500) < 1.0,
    'expected ' + result.frequency + ' Hz to be within 1 Hz of 500 Hz');
});

test('follows gradual changes in a real tone', () => {
  const engine = makeEngine(300, 1000);
  const readings = [500, 510, 520].map((freq) =>
    engine.analyzeSamples(makeTone(engine, freq))
  );

  for (const reading of readings) {
    assert.equal(reading.hasSignal, true, JSON.stringify(reading));
  }
  assert.ok(Math.abs(readings[2].frequency - 520) < 1.0);
});

test('follows a sudden large frequency step immediately', () => {
  const engine = makeEngine(300, 2000);
  const first = engine.analyzeSamples(makeTone(engine, 500));
  assert.equal(first.hasSignal, true, JSON.stringify(first));

  const changed = engine.analyzeSamples(makeTone(engine, 1600));
  assert.equal(changed.hasSignal, true, JSON.stringify(changed));
  assert.ok(Math.abs(changed.frequency - 1600) < 1.0);
});

test('rejects broadband noise when no periodic tone is present', () => {
  const engine = makeEngine(300, 2000);
  const noise = makeTone(engine, 0, { amplitude: 0, noiseAmplitude: 0.08 });
  const result = engine.analyzeSamples(noise);

  assert.equal(result.hasSignal, false, JSON.stringify(result));
  assert.equal(result.reason, 'no_periodic_candidate');
});

test('accepts a complex sound and reports its strongest component', () => {
  const engine = makeEngine(300, 2000);
  const samples = makeTone(engine, 500, {
    amplitude: 0.35,
    secondTone: { frequency: 1200, amplitude: 0.8, phase: 0.4 }
  });
  const result = engine.analyzeSamples(samples);

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(Math.abs(result.frequency - 1200) < 1.0,
    'expected strongest component near 1200 Hz, got ' + result.frequency);
});


test('keeps a regular tone when broadband noise is also present', () => {
  const engine = makeEngine(300, 2000);
  const result = engine.analyzeSamples(makeTone(engine, 730, {
    amplitude: 0.28,
    noiseAmplitude: 0.22
  }));
  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(Math.abs(result.frequency - 730) < 2);
  assert.ok(result.periodicity >= 0.12);
});

test('accepts a weak but measurable sound', () => {
  const engine = makeEngine(300, 800);
  const result = engine.analyzeSamples(makeTone(engine, 500, { amplitude: 0.0001 }));

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(Math.abs(result.frequency - 500) < 1.0);
});

test('accepts a human-voice-like harmonic sound instead of rejecting its harmonics', () => {
  const engine = makeEngine(80, 1000);
  const length = engine.windowSize;
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / SAMPLE_RATE;
    samples[i] =
      0.2 * Math.sin(2 * Math.PI * 120 * t) +
      0.8 * Math.sin(2 * Math.PI * 240 * t) +
      0.3 * Math.sin(2 * Math.PI * 360 * t);
  }
  const result = engine.analyzeSamples(samples);

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(Math.abs(result.frequency - 240) < 1.0,
    'expected strongest harmonic near 240 Hz, got ' + result.frequency);
});

test('supports sub-1 Hz analysis with a longer adaptive window', () => {
  const engine = makeEngine(0.5, 5);
  assert.ok(engine.windowSize >= 131072);

  for (const target of [0.6, 0.9]) {
    const result = engine.analyzeSamples(makeTone(engine, target));
    assert.equal(result.hasSignal, true, JSON.stringify(result));
    assert.ok(Math.abs(result.frequency - target) < 0.12,
      'expected ' + result.frequency + ' Hz to be within 0.12 Hz of ' + target + ' Hz');
  }
});


test('custom band rejects a dominant tone below the selected range instead of selecting noise inside it', () => {
  const engine = makeEngine(16000, 21000);
  const result = engine.analyzeSamples(makeTone(engine, 500));

  assert.equal(result.hasSignal, false, JSON.stringify(result));
  assert.equal(result.reason, 'frequency_out_of_band');
  assert.ok(result.frequency < 16000);
});

test('custom band accepts a real dominant tone inside the selected range', () => {
  const engine = makeEngine(16000, 21000);
  const result = engine.analyzeSamples(makeTone(engine, 18000));

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(result.frequency >= 16000 && result.frequency <= 21000);
  assert.ok(Math.abs(result.frequency - 18000) < 2);
});

test('custom band selects the strongest periodic component inside the band even when a stronger tone is outside it', () => {
  const engine = makeEngine(16000, 21000);
  const result = engine.analyzeSamples(makeTone(engine, 500, {
    amplitude: 0.8,
    secondTone: { frequency: 18000, amplitude: 0.15 }
  }));

  assert.equal(result.hasSignal, true, JSON.stringify(result));
  assert.ok(result.frequency >= 16000 && result.frequency <= 21000);
  assert.ok(Math.abs(result.frequency - 18000) < 2);
});

test('clears the tracked frequency after repeated invalid windows', () => {
  const engine = makeEngine(300, 800);
  const valid = engine.analyzeSamples(makeTone(engine, 500));
  assert.equal(valid.hasSignal, true);

  const silent = new Float32Array(engine.windowSize);
  const firstInvalid = engine.analyzeSamples(silent);
  assert.equal(firstInvalid.hasSignal, false);
  assert.ok(Math.abs(engine.trackedFreq - 500) < 1, 'tracked frequency should remain close to the last valid tone');

  const secondInvalid = engine.analyzeSamples(silent);
  assert.equal(secondInvalid.hasSignal, false);
  assert.equal(engine.trackedFreq, null);
});
