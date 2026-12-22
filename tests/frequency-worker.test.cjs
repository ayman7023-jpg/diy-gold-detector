const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { loadAudioFrequencyEngine } = require('./helpers/load-audio-engine.cjs');
const AudioFrequencyEngine = loadAudioFrequencyEngine();

test('DSP worker receives audio blocks and returns analysis messages', () => {
  const source = fs.readFileSync('www/frequency-worker.js', 'utf8');
  const sent = [];
  const scope = {
    AudioFrequencyEngine,
    Float32Array,
    ArrayBuffer,
    Math,
    Number,
    Boolean,
    Set,
    self: {
      postMessage(message) {
        sent.push(message);
      }
    },
    importScripts() {
      // The engine is injected from the Node module for this worker-scope test.
    }
  };

  vm.runInNewContext(source, scope, { filename: 'frequency-worker.js' });

  scope.self.onmessage({
    data: {
      type: 'init',
      sampleRate: 48000,
      bandConfig: { enabled: true, minHz: 300, maxHz: 800, minCycles: 3 }
    }
  });

  assert.equal(sent[0].type, 'ready');
  assert.equal(sent[0].sampleRate, 48000);

  const n = sent[0].windowSize;
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = 0.7 * Math.sin((2 * Math.PI * 500 * i) / 48000);
  }

  scope.self.onmessage({
    data: { type: 'samples', buffer: samples.buffer }
  });

  const analysis = sent.find((message) => message.type === 'analysis');
  assert.ok(analysis, 'worker should send an analysis message');
  assert.equal(analysis.result.hasSignal, true, JSON.stringify(analysis.result));
  assert.ok(Math.abs(analysis.result.frequency - 500) < 1.0);
});
