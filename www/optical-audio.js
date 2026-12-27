(function(){
'use strict';
const $=id=>document.getElementById(id);let ctx=null,stream=null,source=null,gain=null,processor=null,outputMute=null,worker=null,running=false,deviceChange=null;
function setStatus(s){$('hudInputStatus').textContent=s;}
function stop(){
 running=false;if(processor){processor.disconnect();processor.onaudioprocess=null;processor=null;}if(source){source.disconnect();source=null;}if(gain){gain.disconnect();gain=null;}if(outputMute){outputMute.disconnect();outputMute=null;}
 if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}if(worker){worker.terminate();worker=null;}if(ctx){ctx.close().catch(()=>{});ctx=null;}
 if(deviceChange&&navigator.mediaDevices.removeEventListener)navigator.mediaDevices.removeEventListener('devicechange',deviceChange);deviceChange=null;
 $('hudAudioToggle').textContent='بدء تحليل التردد';$('hudAudioToggle').classList.remove('is-running');$('hudRunState').textContent='التحليل متوقف';$('hudSetReference').disabled=true;$('hudGainInfo').textContent='كسب المايك: متوقف';setStatus('تم إيقاف مدخل الصوت.');
 window.dispatchEvent(new CustomEvent('hud-audio-state',{detail:{running:false}}));
}
async function refreshInputs(){
 if(!navigator.mediaDevices||!navigator.mediaDevices.enumerateDevices)return;
 try{const old=$('hudAudioDevice').value,devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'),select=$('hudAudioDevice');select.replaceChildren();
 const def=document.createElement('option');def.value='';def.textContent='المدخل الافتراضي';select.appendChild(def);
 devices.forEach((d,i)=>{const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||('مدخل صوت '+(i+1));select.appendChild(o);});
 if([...select.options].some(o=>o.value===old))select.value=old;setStatus('تم العثور على '+devices.length+' مداخل صوت.');
 }catch(e){setStatus('تعذر قراءة قائمة المداخل: '+e.message);}
}
function isBluetoothLabel(label){const s=String(label||'').toLowerCase();return ['bluetooth','hands-free','hands free','headset','airpods','buds','hfp','hsp'].some(k=>s.includes(k));}
function band(){return{enabled:$('hudBandEnabled').checked,minHz:Number($('hudBandMin').value),maxHz:Number($('hudBandMax').value),minCycles:3};}
function applyBand(){const b=band();if(b.enabled&&(!Number.isFinite(b.minHz)||!Number.isFinite(b.maxHz)||b.minHz<=0||b.maxHz<=b.minHz||b.maxHz>24000)){setStatus('تحقق من حدود نطاق التردد.');return;}if(worker)worker.postMessage({type:'set-band',config:b});setStatus('تم تطبيق نطاق التردد '+(b.enabled?b.minHz+'–'+b.maxHz+' Hz':'الافتراضي')+'.');}
async function start(){
 if(running)return;const mode=$('hudAudioSource').value,selected=$('hudAudioDevice').value;
 if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){setStatus('المتصفح لا يدعم مدخل الصوت.');return;}
 try{
 setStatus('جارٍ فتح مدخل الصوت...');
 if(mode==='bluetooth'){const list=await navigator.mediaDevices.enumerateDevices(),bt=list.find(d=>d.kind==='audioinput'&&d.deviceId===selected&&isBluetoothLabel(d.label));if(!selected||!bt)throw new Error('اختر مدخل سماعة يظهر اسمه كـ Bluetooth أو Headset. لن يتم استخدام مايك الهاتف بديلاً.');}
 const constraints={audio:{channelCount:{ideal:1},echoCancellation:false,noiseSuppression:false,autoGainControl:mode==='mic',sampleRate:{ideal:48000},...(selected?{deviceId:{exact:selected}}:{})},video:false};
 stream=await navigator.mediaDevices.getUserMedia(constraints);const track=stream.getAudioTracks()[0];if(!track||track.readyState!=='live')throw new Error('لم يتم فتح مدخل صوت حي.');
 if(mode==='bluetooth'){const actual=track.getSettings?track.getSettings().deviceId:'',inputs=await navigator.mediaDevices.enumerateDevices(),entry=inputs.find(d=>d.kind==='audioinput'&&d.deviceId===actual);if(!selected||actual!==selected||!isBluetoothLabel(entry&&entry.label||track.label))throw new Error('تعذر تأكيد مدخل البلوتوث المحدد؛ أوقفنا التحليل لمنع التحويل إلى مايك الهاتف.');}
 const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw new Error('Web Audio غير مدعوم.');ctx=new AC();if(ctx.state==='suspended')await ctx.resume();
 source=ctx.createMediaStreamSource(stream);gain=ctx.createGain();gain.gain.value=mode==='mic'?15.85:1;processor=ctx.createScriptProcessor(1024,1,1);outputMute=ctx.createGain();outputMute.gain.value=0;worker=new Worker('./optical-dsp-worker.js');
 worker.onmessage=e=>{const m=e.data||{};if(m.type==='analysis'&&m.result)window.dispatchEvent(new CustomEvent('hud-audio-analysis',{detail:m.result}));if(m.type==='ready')$('hudSampleInfo').textContent='معدل العينات: '+Math.round(ctx.sampleRate)+' Hz';};
 worker.onerror=()=>setStatus('تعطل عامل تحليل التردد الخلفي.');worker.postMessage({type:'init',sampleRate:ctx.sampleRate,bandConfig:band()});
 processor.onaudioprocess=e=>{if(!running||!worker)return;const copy=new Float32Array(e.inputBuffer.getChannelData(0));worker.postMessage({type:'samples',buffer:copy.buffer},[copy.buffer]);};
 source.connect(gain);gain.connect(processor);processor.connect(outputMute);outputMute.connect(ctx.destination);running=true;
 $('hudAudioToggle').textContent='إيقاف تحليل التردد';$('hudAudioToggle').classList.add('is-running');$('hudRunState').textContent='التحليل يعمل';$('hudSetReference').disabled=false;
 $('hudGainInfo').textContent=mode==='mic'?'كسب المايك: AGC +24 dB رقمي':'كسب الإدخال: ×1';
 setStatus(mode==='bluetooth'?'البلوتوث متصل وتم التحقق من المدخل.':mode==='aux'?'تم فتح المدخل السلكي/الخارجي المحدد.':'تم تشغيل مايك الهاتف مع تعزيز الكسب.');
 window.dispatchEvent(new CustomEvent('hud-audio-state',{detail:{running:true,mode,sampleRate:ctx.sampleRate}}));
 track.addEventListener('ended',()=>{if(running){setStatus('انقطع مدخل الصوت.');stop();}});
 deviceChange=()=>{if(running&&mode==='bluetooth')refreshInputs();};if(navigator.mediaDevices.addEventListener)navigator.mediaDevices.addEventListener('devicechange',deviceChange);await refreshInputs();
 }catch(e){stop();setStatus(e.message||'تعذر تشغيل مدخل الصوت.');}
}
function bind(){
 $('hudAudioToggle').addEventListener('click',()=>running?stop():start());$('hudRefreshInputs').addEventListener('click',refreshInputs);$('hudApplyBand').addEventListener('click',applyBand);
 $('hudAudioSource').addEventListener('change',()=>{if(running)stop();$('hudGainInfo').textContent=$('hudAudioSource').value==='mic'?'كسب المايك: AGC + ×8 رقمي':'كسب الإدخال: ×1';});
 window.addEventListener('pagehide',stop);refreshInputs();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();