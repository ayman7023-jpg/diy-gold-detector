const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadAudioFrequencyEngine() {
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'www', 'audio-engine.js'),
    'utf8'
  );
  const context = vm.createContext({});
  vm.runInContext(source, context, { filename: 'audio-engine.js' });
  if (typeof context.AudioFrequencyEngine !== 'function') {
    throw new Error('AudioFrequencyEngine did not initialize in the browser-script test context');
  }
  return context.AudioFrequencyEngine;
}

module.exports = { loadAudioFrequencyEngine };
