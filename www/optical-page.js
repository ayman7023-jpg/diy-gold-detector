(function(){
'use strict';
const $=id=>document.getElementById(id);
const state={running:false,mode:'led',lastFrame:null,lastSignal:null};
function setText(id,value){const el=$(id);if(el)el.textContent=value;}
function setModeUI(){
 state.mode=$('opticalMode').value;
 $('opticalLedCalibration').hidden=state.mode!=='led';
 $('opticalDisplaySettings').hidden=state.mode!=='display';
 $('opticalGaugeSettings').hidden=state.mode!=='gauge';
 setText('opticalSourceType',state.mode==='led'?'LED':state.mode==='display'?'شاشة رقمية':'مؤشر تناظري');
 setText('opticalUnit',state.mode==='led'?'Hz':state.mode==='display'?'قراءة':'قيمة');
 setText('opticalValue','--');setText('opticalReadingMessage','تم تغيير نمط التحليل. شغّل الكاميرا لبدء الالتقاط.');
}
function drawSignalGraph(profile){
 const canvas=$('opticalSignalGraph');if(!canvas)return;
 const width=Math.max(320,canvas.clientWidth||640),height=180,dpr=Math.min(2,window.devicePixelRatio||1);
 canvas.width=Math.floor(width*dpr);canvas.height=Math.floor(height*dpr);
 const c=canvas.getContext('2d');c.scale(dpr,dpr);c.clearRect(0,0,width,height);
 c.strokeStyle='rgba(117,151,180,.18)';c.lineWidth=1;
 for(let y=20;y<height;y+=40){c.beginPath();c.moveTo(0,y);c.lineTo(width,y);c.stroke();}
 if(!profile||profile.length<2){c.fillStyle='#7892aa';c.font='13px system-ui';c.textAlign='center';c.fillText('بانتظار بيانات صفوف الصورة...',width/2,height/2);return;}
 let min=Math.min(...profile),max=Math.max(...profile);if(max-min<1)max=min+1;
 c.beginPath();
 profile.forEach((v,i)=>{const x=i/(profile.length-1)*width,y=height-12-((v-min)/(max-min))*(height-28);if(i===0)c.moveTo(x,y);else c.lineTo(x,y);});
 c.strokeStyle='#59e2a0';c.lineWidth=2;c.stroke();
 c.lineTo(width,height-12);c.lineTo(0,height-12);c.closePath();c.fillStyle='rgba(53,207,120,.10)';c.fill();
}
function drawStripes(profile,periodRows,confidence){
 const root=$('opticalStripePattern');if(!root)return;
 root.replaceChildren();
 if(!profile||profile.length<8||!Number.isFinite(periodRows)){const span=document.createElement('span');span.textContent='لم يتم رصد نمط أشرطة واضح';root.appendChild(span);return;}
 const count=Math.min(100,profile.length),step=Math.max(1,Math.floor(profile.length/count));
 for(let i=0;i<count;i++){
  const v=profile[Math.min(profile.length-1,i*step)],bar=document.createElement('i');
  bar.style.opacity=String(.18+(v/255)*.82);bar.style.background=v>128?'#e9fff2':'#172b3c';root.appendChild(bar);
 }
 setText('opticalPeriodRows',periodRows+' px');
}
function onVisualFrame(e){
 const f=e.detail||{};state.lastFrame=f;
 if(f.rowProfile&&f.rowProfile.length)drawSignalGraph(f.rowProfile);
 drawStripes(f.rowProfile,f.periodRows,f.confidence);
 if(Number.isFinite(f.periodRows))setText('opticalPeriodRows',f.periodRows+' px');
 if(Number.isFinite(f.fps))setText('opticalFps',f.fps.toFixed(1)+' FPS');
 setText('opticalConfidenceText',Math.round((f.confidence||0)*100)+'%');
 $('opticalConfidenceBar').style.width=Math.round((f.confidence||0)*100)+'%';
}
function onSignal(e){
 const f=e.detail||{};
 if(Number.isFinite(f.normalizedValue)&&f.confidence>=.62){
  state.lastSignal=f;
  setText('opticalValue',state.mode==='led'?f.normalizedValue.toFixed(1):Number(f.normalizedValue).toFixed(2));
  setText('opticalUnit',state.mode==='led'?'Hz':state.mode==='display'?'قراءة':'قيمة');
  setText('opticalReadingMessage',state.mode==='led'?'قراءة LED بعد المعايرة':'قراءة بصرية تم قبولها بعد التحقق من الثقة');
  setText('opticalConfidenceText',Math.round(f.confidence*100)+'%');
  $('opticalConfidenceBar').style.width=Math.round(f.confidence*100)+'%';
 }else{
  setText('opticalValue','--');
  setText('opticalReadingMessage',f.message||'لا توجد قراءة موثوقة حالياً.');
 }
}
function bind(){
 $('opticalMode').addEventListener('change',setModeUI);
 window.addEventListener('optical-camera-info',e=>{
  const d=e.detail||{};setText('opticalResolution',(d.width||'--')+' × '+(d.height||'--'));setText('opticalFps',(Number(d.fps)||0).toFixed(1)+' FPS');
 });
 window.addEventListener('optical-mode-start',e=>{
  state.running=true;state.mode=(e.detail&&e.detail.mode)||state.mode;
  $('opticalStartBtn').textContent='إيقاف الكاميرا البصرية';$('opticalStartBtn').classList.add('is-running');
  $('opticalPageState').textContent='الكاميرا تعمل';$('opticalPageState').classList.add('is-running');
  setText('opticalReadingMessage','الكاميرا تعمل. ننتظر التقاط نمط موثوق.');
 });
 window.addEventListener('optical-mode-stop',()=>{
  state.running=false;$('opticalStartBtn').textContent='تشغيل الكاميرا البصرية';$('opticalStartBtn').classList.remove('is-running');
  $('opticalPageState').textContent='الكاميرا متوقفة';$('opticalPageState').classList.remove('is-running');
  setText('opticalValue','--');setText('opticalConfidenceText','--');$('opticalConfidenceBar').style.width='0%';
 });
 window.addEventListener('optical-visual-frame',onVisualFrame);
 window.addEventListener('optical-signal',onSignal);
 window.addEventListener('optical-calibrated',e=>{
  const d=e.detail||{};setText('opticalCalibrationState','تمت المعايرة');
  setText('opticalCalibrationDetail',d.knownHz+' Hz مرجعي');
  setText('opticalRowTime',(d.rowTimeSeconds*1e6).toFixed(3)+' µs');
  setText('opticalCalibrationNote','تمت معايرة زمن الصف مبدئياً عند '+d.knownHz+' Hz. يلزم التحقق بمصدر معلوم آخر.');
 });
 setModeUI();drawSignalGraph([]);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();