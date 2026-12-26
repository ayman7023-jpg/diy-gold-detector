(function(){
'use strict';
const $=id=>document.getElementById(id);
let stream=null,worker=null,video=null,canvas=null,ctx=null,running=false,framePending=false,raf=0,frameTimer=0;
let mode='led',roi={x:.2,y:.2,w:.6,h:.6},rowTimeSeconds=null,lastFrequency=null,frequencySamples=[],readingSamples=[],lastFrameAt=0;
let drag=null,frameCount=0,lastFpsAt=0,measuredFps=0;
function status(message){const el=$('opticalStatus');if(el)el.textContent=message;}
function emit(name,detail){window.dispatchEvent(new CustomEvent(name,{detail}));}
function stopTracks(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}if(video)video.srcObject=null;}
function stopLoop(){if(raf&&video&&video.cancelVideoFrameCallback)video.cancelVideoFrameCallback(raf);raf=0;if(frameTimer)clearTimeout(frameTimer);frameTimer=0;framePending=false;}
function stop(){
 running=false;stopLoop();stopTracks();if(worker){worker.terminate();worker=null;}rowTimeSeconds=null;lastFrequency=null;frequencySamples=[];readingSamples=[];
 $('opticalStartBtn').textContent='تشغيل الكاميرا البصرية';$('opticalStartBtn').classList.remove('is-running');$('opticalCalibrateBtn').disabled=true;
 status('الكاميرا البصرية متوقفة');emit('optical-mode-stop',{});
}
function updateRoi(){const el=$('opticalRoi');if(!el)return;el.style.left=(roi.x*100)+'%';el.style.top=(roi.y*100)+'%';el.style.width=(roi.w*100)+'%';el.style.height=(roi.h*100)+'%';}
function setRoiFromPointer(e){
 const rect=$('opticalPreview').getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
 if(drag.resize){roi.w=Math.max(.12,Math.min(.9,x-roi.x));roi.h=Math.max(.12,Math.min(.9,y-roi.y));}
 else{roi.x=Math.max(0,Math.min(.88,x-drag.dx));roi.y=Math.max(0,Math.min(.88,y-drag.dy));roi.x=Math.min(roi.x,1-roi.w);roi.y=Math.min(roi.y,1-roi.h);}
 updateRoi();
}
function setupRoi(){
 const el=$('opticalRoi'),handle=el&&el.querySelector('i');if(!el)return;
 el.addEventListener('pointerdown',e=>{drag={resize:e.target===handle,dx:(e.clientX-el.getBoundingClientRect().left)/$('opticalPreview').getBoundingClientRect().width,dy:(e.clientY-el.getBoundingClientRect().top)/$('opticalPreview').getBoundingClientRect().height};el.setPointerCapture(e.pointerId);e.preventDefault();});
 el.addEventListener('pointermove',e=>{if(drag)setRoiFromPointer(e);});
 el.addEventListener('pointerup',()=>{drag=null;});el.addEventListener('pointercancel',()=>{drag=null;});
}
function processFrame(){
 if(!running||framePending||!video||video.readyState<2)return;
 const now=performance.now(),minimumInterval=$('opticalLowPower')&&$('opticalLowPower').checked?125:66;
 if(now-lastFrameAt<minimumInterval)return;lastFrameAt=now;
 framePending=true;
 try{
  const w=video.videoWidth,h=video.videoHeight;if(!w||!h){framePending=false;return;}
  canvas.width=w;canvas.height=h;ctx.drawImage(video,0,0,w,h);
  const image=ctx.getImageData(0,0,w,h);
  frameCount++;const now=performance.now();if(now-lastFpsAt>=1000){measuredFps=frameCount*1000/(now-lastFpsAt);frameCount=0;lastFpsAt=now;}
  worker.postMessage({type:'analyze',pixels:image.data,width:w,height:h,roi,mode},[image.data.buffer]);
 }catch(error){framePending=false;status('تعذر تحليل إطار الكاميرا: '+(error.message||''));}
}
function schedule(){
 if(!running)return;
 if(video&&video.requestVideoFrameCallback){raf=video.requestVideoFrameCallback(()=>{processFrame();schedule();});}
 else{frameTimer=setTimeout(()=>{processFrame();schedule();},100);}
}
function smoothReading(value){readingSamples.push(value);if(readingSamples.length>5)readingSamples.shift();const values=[...readingSamples].sort((a,b)=>a-b);return values[Math.floor(values.length/2)];}
function onWorkerMessage(e){
 framePending=false;const r=e.data||{};if(!running)return;
 if(mode==='led')emit('optical-visual-frame',{periodRows:r.periodRows||null,confidence:r.confidence||0,rowProfile:r.rowProfile||[],fps:measuredFps,ok:!!r.ok});
 if(mode==='led'){
  if(!r.ok){status('لا تظهر أشرطة وميض واضحة داخل المنطقة المحددة. جرّب سطحاً أبيض مضاءً بالـLED.');emit('optical-signal',{mode,confidence:r.confidence||0,message:'لا يوجد نمط أشرطة واضح'});return;}
  if(!rowTimeSeconds){status('تم رصد أشرطة مكانية ('+r.periodRows+' صفاً). أدخل تردداً معلوماً واضغط معايرة الكاميرا. FPS: '+measuredFps.toFixed(1));emit('optical-signal',{mode,confidence:0,message:'الكاميرا غير معايرة؛ لا يمكن تحويل الأشرطة إلى Hz بعد.'});return;}
  const frequency=1/(r.periodRows*rowTimeSeconds);
  if(!Number.isFinite(frequency)||frequency<1000||frequency>6000){emit('optical-signal',{mode,confidence:0,message:'القراءة خارج نطاق القياس المعتمد.'});return;}
  frequencySamples.push(frequency);if(frequencySamples.length>5)frequencySamples.shift();
  const sorted=[...frequencySamples].sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];
  lastFrequency=median;
  status('LED · '+median.toFixed(1)+' Hz · ثقة '+Math.round(r.confidence*100)+'% · FPS '+measuredFps.toFixed(1));
  emit('optical-signal',{timestamp:Date.now(),source:'camera',mode,normalizedValue:median,deltaValue:null,confidence:r.confidence,rawReading:{periodRows:r.periodRows,rowTimeSeconds}});
 }else if(mode==='display'){
  if(r.ok&&r.confidence>=.8){const value=smoothReading(r.rawReading);status('قراءة الشاشة: '+value+' · ثقة '+Math.round(r.confidence*100)+'%');emit('optical-signal',{timestamp:Date.now(),source:'camera',mode,normalizedValue:value,deltaValue:null,confidence:r.confidence,rawReading:r.rawReading});}
  else{status('تعذر قراءة الشاشة الرقمية بثقة كافية. استخدم شاشة واضحة بأرقام سباعية المقاطع.');emit('optical-signal',{mode,confidence:0,message:'قراءة OCR غير موثوقة'});}
 }else{
  const min=Number($('opticalGaugeMin').value),max=Number($('opticalGaugeMax').value);
  if(r.ok&&r.confidence>=.62&&Number.isFinite(min)&&Number.isFinite(max)&&max>min){
   const rawValue=min+((r.angleDegrees+150)/300)*(max-min),value=smoothReading(rawValue);
   status('زاوية المؤشر '+r.angleDegrees.toFixed(1)+'° · القيمة '+value.toFixed(2));
   emit('optical-signal',{timestamp:Date.now(),source:'camera',mode,normalizedValue:value,deltaValue:null,confidence:r.confidence,rawReading:{angleDegrees:r.angleDegrees,value:rawValue}});
  }else{status('لم يتم تحديد إبرة القياس بثقة كافية.');emit('optical-signal',{mode,confidence:0,message:'تعذر تحديد زاوية المؤشر'});}
 }
}
async function start(){
 if(running)return;
 if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){status('المتصفح لا يدعم تشغيل الكاميرا.');return;}
 mode=$('opticalMode').value;status('طلب إذن الكاميرا...');
 try{
  emit('optical-mode-request',{mode});
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:15,max:15}},audio:false});
  video=$('opticalVideo');canvas=$('opticalOverlay');ctx=canvas.getContext('2d',{willReadFrequently:true});
  video.srcObject=stream;await video.play();
  worker=new Worker('./optical-camera-worker.js');worker.onmessage=onWorkerMessage;worker.onerror=()=>status('تعذر تشغيل عامل تحليل الصورة.');
  running=true;rowTimeSeconds=null;lastFrequency=null;frequencySamples=[];readingSamples=[];frameCount=0;lastFpsAt=performance.now();lastFrameAt=0;
  $('opticalStartBtn').textContent='إيقاف الكاميرا البصرية';$('opticalStartBtn').classList.add('is-running');$('opticalCalibrateBtn').disabled=mode!=='led';
  const track=stream.getVideoTracks()[0],settings=track&&track.getSettings?track.getSettings():{};
  measuredFps=Number(settings.frameRate)||0;
  status('الكاميرا تعمل · '+(settings.width||video.videoWidth)+'×'+(settings.height||video.videoHeight)+' · FPS '+measuredFps.toFixed(1));
  emit('optical-camera-info',{width:settings.width||video.videoWidth,height:settings.height||video.videoHeight,fps:measuredFps,mode});
  emit('optical-mode-start',{mode});schedule();
 }catch(error){stopTracks();status(error&&error.name==='NotAllowedError'?'لم يتم منح إذن الكاميرا.':'تعذر تشغيل الكاميرا: '+(error.message||error));}
}
function calibrate(){
 if(!running||mode!=='led'||!Number.isFinite(window.__opticalLastPeriodRows)||window.__opticalLastConfidence<0.55){status('انتظر ظهور أشرطة LED واضحة بثقة كافية قبل المعايرة.');return;}
 const known=Number($('opticalCalibrationHz').value);
 if(!Number.isFinite(known)||known<1000||known>6000){status('أدخل تردداً معلوماً بين 1000 و6000 Hz.');return;}
 const period=window.__opticalLastPeriodRows;
 if(!Number.isFinite(period)||period<2){status('لم يتم رصد فترة مكانية صالحة للمعايرة.');return;}
 rowTimeSeconds=1/(known*period);frequencySamples=[];status('تمت المعايرة عند '+known+' Hz. اختبرها بتردد معلوم آخر قبل الاعتماد.');emit('optical-calibrated',{knownHz:known,periodRows:period,rowTimeSeconds});
}
function bind(){
 setupRoi();$('opticalStartBtn').addEventListener('click',()=>running?stop():start());
 $('opticalCalibrateBtn').addEventListener('click',calibrate);
 $('opticalMode').addEventListener('change',()=>{if(running){stop();start();}});
 window.addEventListener('optical-stop-request',stop);
 window.addEventListener('pagehide',stop);
}
const originalOnWorkerMessage=onWorkerMessage;
onWorkerMessage=function(e){if(e.data&&Number.isFinite(e.data.periodRows)){window.__opticalLastPeriodRows=e.data.periodRows;window.__opticalLastConfidence=e.data.confidence||0;}originalOnWorkerMessage(e);};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
window.OpticalCameraInput={stop,get running(){return running;}};
})();