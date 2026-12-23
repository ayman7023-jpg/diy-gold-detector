/* Background DSP worker. Audio is copied from the WebAudio processor and
 * analyzed off the UI thread. This is a Web Worker, not an AudioWorklet. */
importScripts('./audio-engine.js');

let engine = null;

self.onmessage = (event) => {
  const message = event.data || {};

  if (message.type === 'init') {
    engine = new AudioFrequencyEngine();
    engine.sampleRate = Math.max(8000, Number(message.sampleRate) || 48000);
    engine.nyquist = engine.sampleRate / 2;
    engine.setBandConfig(message.bandConfig || {});
    engine.setEnvironmentEnabled(Boolean(message.environmentEnabled));
    engine.onAnalysis = (result) => {
      self.postMessage({ type: 'analysis', result });
    };
    self.postMessage({
      type: 'ready',
      sampleRate: engine.sampleRate,
      windowSize: engine.windowSize
    });
    return;
  }

  if (!engine) return;

  if (message.type === 'set-band') {
    engine.setBandConfig(message.config || {});
    return;
  }

  if (message.type === 'reset') {
    engine.resetTracker();
    return;
  }

  if (message.type === 'set-environment') {
    engine.setEnvironmentEnabled(Boolean(message.enabled));
    return;
  }

  if (message.type === 'samples' && message.buffer instanceof ArrayBuffer) {
    engine.pushSamples(new Float32Array(message.buffer));
  }
};
