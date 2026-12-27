(function(){
'use strict';
const $=id=>document.getElementById(id);
const s={layout:'architect',camera:false,stream:null,raf:0,lastDraw:0,current:null,reference:null,delta:null,confidence:0,invert:false,strength:0,kind:'balanced'};
const canvas=$('hudCanvas'),ctx=canvas.getContext('2d');
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function tol(){return Number($('hudTolerance').value)||0;}
function span(){return 200-(Number($('hudSensitivity').value)||0)*1.9;}
function fmt(v,n=2){return Number.isFinite(v)?v.toFixed(n):'--';}
function status(t){$('hudStatus').textContent=t;}
function update(){
 $('hudCurrentFrequency').textContent=fmt(s.current,2);$('hudReferenceFrequency').textContent=fmt(s.reference,2);
 $('hudDeltaFrequency').textContent=s.delta===null?'--':(s.delta>=0?'+':'')+fmt(s.delta,2);
 $('hudDeltaValue').textContent='Δf = '+(s.delta===null?'--':(s.delta>=0?'+':'')+fmt(s.delta,2))+' Hz';
 $('hudReferenceOverlay').textContent='المرجع: '+fmt(s.reference,2)+' Hz';$('hudDeltaOverlay').textContent='Δf: '+(s.delta===null?'--':fmt(s.delta,2))+' Hz';
 $('hudSignalStrength').textContent=String(Math.round(s.strength*100));
 const balanced=s.kind==='balanced';const precious=(s.kind==='precious');
 $('hudClassification').textContent=balanced?'لا يوجد معدن':precious?'معدن ثمين':'معدن حديدي';
 $('hudPolarityHint').textContent=balanced?'ضمن نطاق السماحية':(s.invert?'القطبية معكوسة':'حسب القطبية الأصلية');
 $('hudSignalState').textContent=balanced?'متوازن':precious?'انحراف موجب':'انحراف سالب';
 $('hudSignalState').style.color=balanced?'#d6e9e4':precious?'#35e69a':'#f0c34c';
 $('hudDeltaFrequency').style.color=balanced?'#e6f5f2':precious?'#35e69a':'#f0c34c';
}
function analyze(){
 if(s.current===null||s.reference===null){s.delta=null;s.kind='balanced';s.strength=0;update();return;}
 s.delta=s.current-s.reference;const a=Math.abs(s.delta),t=tol();
 if(a<=t){s.kind='balanced';s.strength=0;}
 else{const signed=s.delta*(s.invert?-1:1);s.kind=signed>0?'precious':'ferrous';s.strength=clamp(a/Math.max(1,span()),0,1);}
 update();
}
function setLayout(layout){
 s.layout=layout;document.querySelectorAll('.hud-layout-btn').forEach(b=>{const active=b.dataset.layout===layout;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
}
function resize(){
 const rect=canvas.getBoundingClientRect(),dpr=Math.min(1.5,window.devicePixelRatio||1);
 const w=Math.max(1,Math.floor(rect.width*dpr)),h=Math.max(1,Math.floor(rect.height*dpr));
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
}
function color(){return s.kind==='balanced'?'#8aa9ae':s.kind==='precious'?'#35e69a':'#f0c34c';}
function drawArchitect(c,w,h){
 const mid=w/2,y=h*.56,half=w*.42,scale=Math.max(1,span()),zone=clamp(tol()/scale*half,5,half*.3),reach=s.strength*half*.82;
 c.lineWidth=Math.max(1,w*.0015);c.strokeStyle='rgba(134,181,183,.58)';c.beginPath();c.moveTo(w*.08,y);c.lineTo(w*.92,y);c.stroke();
 c.fillStyle='rgba(119,161,164,.16)';c.fillRect(mid-zone,y-h*.065,zone*2,h*.13);
 c.strokeStyle='rgba(193,223,216,.8)';c.beginPath();c.moveTo(mid-zone,y-h*.11);c.lineTo(mid-zone,y+h*.11);c.moveTo(mid+zone,y-h*.11);c.lineTo(mid+zone,y+h*.11);c.stroke();
 c.fillStyle='#d7e8e4';c.font='bold '+Math.max(12,h*.035)+'px system-ui';c.textAlign='center';c.fillText('−',mid-zone,y-h*.16);c.fillText('+',mid+zone,y-h*.16);
 c.fillStyle='rgba(224,244,239,.72)';c.font=Math.max(10,h*.025)+'px system-ui';c.fillText('منطقة السماحية',mid,y+h*.19);
 if(s.kind!=='balanced'&&reach>0){const dir=s.delta*(s.invert?-1:1)>0?1:-1,x2=mid+dir*reach;c.strokeStyle=color();c.lineWidth=Math.max(3,h*.012);c.beginPath();c.moveTo(mid,y);c.lineTo(x2,y);c.stroke();c.fillStyle=color();c.beginPath();c.arc(x2,y,Math.max(4,h*.014),0,Math.PI*2);c.fill();}
 c.fillStyle='#e8f6f1';c.font='600 '+Math.max(13,h*.042)+'px ui-monospace,monospace';c.fillText(s.delta===null?'Δf -- Hz':(s.delta>=0?'+':'')+fmt(s.delta,2)+' Hz',mid,h*.31);
 c.fillStyle=color();c.font='bold '+Math.max(12,h*.034)+'px system-ui';c.fillText(s.kind==='balanced'?'NO METAL':s.kind==='precious'?'PRECIOUS':'FERROUS',mid,h*.79);
}
function drawRadar(c,w,h,now){
 const cx=w/2,cy=h*.76,r=Math.min(w*.36,h*.62),start=Math.PI,end=2*Math.PI;
 c.lineWidth=Math.max(2,w*.004);c.strokeStyle='rgba(124,171,172,.65)';c.beginPath();c.arc(cx,cy,r,start,end);c.stroke();
 for(let i=0;i<=10;i++){const a=start+(end-start)*i/10;c.beginPath();c.moveTo(cx+Math.cos(a)*(r*.9),cy+Math.sin(a)*(r*.9));c.lineTo(cx+Math.cos(a)*r,cy+Math.sin(a)*r);c.stroke();}
 for(let k=1;k<=3;k++){c.beginPath();c.arc(cx,cy,r*k/4,start,end);c.strokeStyle='rgba(95,148,151,.22)';c.stroke();}
 const signed=s.delta===null?0:s.delta*(s.invert?-1:1),angle=Math.PI+clamp(signed/Math.max(1,span()),-1,1)*Math.PI;
 const pulse=1+Math.sin(now/180)*.12;
 c.strokeStyle=color();c.lineWidth=Math.max(2,w*.004);c.beginPath();c.moveTo(cx,cy);c.lineTo(cx+Math.cos(angle)*r*.92,cy+Math.sin(angle)*r*.92);c.stroke();
 c.fillStyle=color();c.beginPath();c.arc(cx+Math.cos(angle)*r*.92,cy+Math.sin(angle)*r*.92,Math.max(5,w*.012)*pulse,0,Math.PI*2);c.fill();
 c.fillStyle='rgba(6,17,23,.94)';c.beginPath();c.arc(cx,cy,r*.35,0,Math.PI*2);c.fill();c.strokeStyle='rgba(95,170,145,.7)';c.stroke();
 c.textAlign='center';c.fillStyle='#e4f4ed';c.font='600 '+Math.max(12,h*.04)+'px ui-monospace,monospace';c.fillText(fmt(s.reference,1),cx,cy-4);
 c.fillStyle='#8eaaa9';c.font=Math.max(10,h*.025)+'px system-ui';c.fillText('REFERENCE Hz',cx,cy+h*.045);
 c.fillStyle=color();c.font='bold '+Math.max(12,h*.035)+'px system-ui';c.fillText(s.kind==='balanced'?'BALANCED':s.kind==='precious'?'PRECIOUS':'FERROUS',cx,h*.94);
}
function drawTerrain(c,w,h,now){
 const base=h*.69,amp=h*.17,cols=72;
 for(let layer=0;layer<5;layer++){
  const phase=now/650+layer*.72,depth=layer/5;
  c.beginPath();
  for(let i=0;i<=cols;i++){const x=i/cols*w;const wave=Math.sin(i*.19+phase)*.55+Math.sin(i*.075-phase*1.3)*.35;const y=base+layer*h*.045-wave*amp*(.35+s.strength*.8)*(1-depth*.5);if(i===0)c.moveTo(x,y);else c.lineTo(x,y);}
  c.lineTo(w,h);c.lineTo(0,h);c.closePath();c.fillStyle=s.kind==='balanced'?'rgba(84,148,148,'+(0.035+layer*.012)+')':s.kind==='precious'?'rgba(42,224,142,'+(0.045+layer*.018)+')':'rgba(239,188,57,'+(0.045+layer*.018)+')';c.fill();
  c.strokeStyle=s.kind==='balanced'?'rgba(118,183,178,.35)':s.kind==='precious'?'rgba(53,230,154,.52)':'rgba(240,195,76,.52)';c.lineWidth=1;c.stroke();
 }
 c.textAlign='center';c.fillStyle='#e4f4ed';c.font='600 '+Math.max(13,h*.04)+'px ui-monospace,monospace';c.fillText(s.delta===null?'Δf -- Hz':(s.delta>=0?'+':'')+fmt(s.delta,2)+' Hz',w/2,h*.2);
 c.fillStyle=color();c.font='bold '+Math.max(12,h*.034)+'px system-ui';c.fillText(s.kind==='balanced'?'NO METAL':s.kind==='precious'?'PRECIOUS METAL':'FERROUS METAL',w/2,h*.29);
}
function frame(now){
 s.raf=requestAnimationFrame(frame);const interval=s.camera?33:100;if(now-s.lastDraw<interval)return;s.lastDraw=now;resize();
 const w=canvas.width,h=canvas.height,c=ctx;c.clearRect(0,0,w,h);
 c.save();c.strokeStyle='rgba(90,163,154,.22)';c.lineWidth=1;c.strokeRect(w*.025,h*.06,w*.95,h*.88);
 if(s.layout==='architect')drawArchitect(c,w,h);else if(s.layout==='radar')drawRadar(c,w,h,now);else drawTerrain(c,w,h,now);
 c.restore();
}
async function toggleCamera(){
 if(s.camera){s.stream.getTracks().forEach(t=>t.stop());s.stream=null;$('hudCameraVideo').srcObject=null;s.camera=false;$('hudCameraToggle').textContent='تشغيل الكاميرا';$('hudCameraState').textContent='الكاميرا متوقفة';document.querySelector('.hud-stage').classList.remove('camera-on');$('hudCameraPlaceholder').hidden=false;return;}
 try{status('جارٍ تشغيل الكاميرا...');s.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:360},frameRate:{ideal:30,max:30}},audio:false});const v=$('hudCameraVideo');v.srcObject=s.stream;await v.play();s.camera=true;$('hudCameraToggle').textContent='إطفاء الكاميرا';$('hudCameraState').textContent='الكاميرا تعمل · 640×360 تقريباً';document.querySelector('.hud-stage').classList.add('camera-on');$('hudCameraPlaceholder').hidden=true;status('الكاميرا تعمل مستقلة عن تحليل الصوت.');}
 catch(e){s.stream=null;status('تعذر تشغيل الكاميرا: '+(e.message||e));}
}
function bind(){
 document.querySelectorAll('.hud-layout-btn').forEach(b=>b.addEventListener('click',()=>setLayout(b.dataset.layout)));
 $('hudCameraToggle').addEventListener('click',toggleCamera);
 $('hudSetReference').addEventListener('click',()=>{if(Number.isFinite(s.current)){s.reference=s.current;analyze();status('تم تعيين المرجع عند '+fmt(s.reference,2)+' Hz.');}});
 $('hudInvert').addEventListener('click',()=>{s.invert=!s.invert;$('hudInvert').setAttribute('aria-pressed',String(s.invert));$('hudInvert').textContent='عكس القطبية: '+(s.invert?'مفعّل':'متوقف');analyze();});
 $('hudTolerance').addEventListener('input',()=>{$('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';analyze();});
 $('hudSensitivity').addEventListener('input',()=>{$('hudSensitivityValue').textContent=fmt(span(),0)+' Hz';analyze();});
 window.addEventListener('hud-audio-analysis',e=>{const a=e.detail||{};if(a.hasSignal&&Number.isFinite(a.frequency)){s.current=a.frequency;s.confidence=a.confidence||0;analyze();$('hudSetReference').disabled=false;}else{$('hudSignalState').textContent='إشارة غير موثوقة';}});
 window.addEventListener('hud-audio-state',e=>{const d=e.detail||{};$('hudRunState').textContent=d.running?'التحليل يعمل':'التحليل متوقف';if(!d.running){s.current=null;s.delta=null;s.strength=0;update();}});
 window.addEventListener('pagehide',()=>{if(s.stream)s.stream.getTracks().forEach(t=>t.stop());cancelAnimationFrame(s.raf);});
 $('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';$('hudSensitivityValue').textContent=fmt(span(),0)+' Hz';setLayout('architect');update();s.raf=requestAnimationFrame(frame);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();