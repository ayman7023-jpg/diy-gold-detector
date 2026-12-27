importScripts('./audio-engine.js');
let engine=null;
self.onmessage=(event)=>{const m=event.data||{};
 if(m.type==='init'){engine=new AudioFrequencyEngine();engine.sampleRate=Math.max(8000,Number(m.sampleRate)||48000);engine.nyquist=engine.sampleRate/2;engine.setBandConfig(m.bandConfig||{});engine.onAnalysis=result=>self.postMessage({type:'analysis',result});self.postMessage({type:'ready',sampleRate:engine.sampleRate,windowSize:engine.windowSize});return;}
 if(!engine)return;if(m.type==='set-band'){engine.setBandConfig(m.config||{});return;}if(m.type==='samples'&&m.buffer instanceof ArrayBuffer)engine.pushSamples(new Float32Array(m.buffer));
};