(function(){
'use strict';
const $=id=>document.getElementById(id);
const s={layout:'architect',camera:false,stream:null,raf:0,lastDraw:0,current:null,reference:null,delta:null,confidence:0,invert:false,strength:0,kind:'balanced',alertEnabled:false,alertContext:null,lastAlertKind:'balanced',velocity:0,stability:0,peakHold:0,peakAt:0,slope:0,deltaNorm:0,history:[],phasePoints:[],lastMetricAt:0,lastMetricDelta:null};
const waterfallBuffer=document.createElement('canvas');const waterfallCtx=waterfallBuffer.getContext('2d');
const canvas=$('hudCanvas'),ctx=canvas.getContext('2d');
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function tol(){return Number($('hudTolerance').value)||0;}
function span(){return clamp(Number($('hudSensitivity').value)||50,10,200);}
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
 if(s.current===null||s.reference===null){s.delta=null;s.kind='balanced';s.strength=0;s.velocity=0;s.stability=0;s.deltaNorm=0;s.lastMetricAt=0;s.lastMetricDelta=null;update();return;}
 s.delta=s.current-s.reference;const a=Math.abs(s.delta),t=tol();
 const now=performance.now(),dt=s.lastMetricAt?Math.max(.001,(now-s.lastMetricAt)/1000):0;
 if(dt&&s.lastMetricDelta!==null){const instant=(s.delta-s.lastMetricDelta)/dt;s.velocity=s.velocity*.58+instant*.42;}else{s.velocity=0;}
 s.lastMetricAt=now;s.lastMetricDelta=s.delta;s.slope=s.velocity;
 const signed=s.delta*(s.invert?-1:1),excess=Math.max(0,a-t);s.deltaNorm=clamp((Math.abs(signed)-t)/Math.max(10,span()),-1,1)*(signed<0?-1:1);
 if(a<=t){s.kind='balanced';s.strength=0;}
 else{ s.kind=signed>0?'precious':'ferrous';s.strength=clamp(excess/Math.max(10,span()),0,1); }
 s.stability=clamp(100-Math.abs(s.velocity)*1.8,0,100);
 if(a>s.peakHold||now-s.peakAt>1500){s.peakHold=a;s.peakAt=now;}else if(now-s.peakAt>0){s.peakHold=Math.max(a,s.peakHold-Math.max(.05,s.peakHold*.012));}
 s.phasePoints.push({x:s.deltaNorm,y:clamp(s.velocity/Math.max(10,span()),-1,1),at:now});if(s.phasePoints.length>30)s.phasePoints.shift();
 s.history.push({at:now,value:s.deltaNorm,kind:s.kind});while(s.history.length&&now-s.history[0].at>8000)s.history.shift();
 update();
 if(s.kind!==s.lastAlertKind){s.lastAlertKind=s.kind;if(s.kind!=='balanced')playAlert(s.kind);}
}
function setLayout(layout){
 s.layout=layout;document.querySelectorAll('.hud-layout-btn').forEach(b=>{const active=b.dataset.layout===layout;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
}
function resize(){
 const rect=canvas.getBoundingClientRect(),dpr=Math.min(1.5,window.devicePixelRatio||1);
 const w=Math.max(1,Math.floor(rect.width*dpr)),h=Math.max(1,Math.floor(rect.height*dpr));
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
}
function color(){return s.kind==='balanced'?'#a9bdc0':s.kind==='precious'?'#35e69a':'#f0c34c';}
function label(){return s.kind==='balanced'?'لا يوجد معدن':s.kind==='precious'?'معدن ثمين':'معدن حديدي';}
function glow(c,col){c.shadowColor=col;c.shadowBlur=18;}
function playAlert(kind){
 if(!s.alertEnabled||!s.alertContext||s.alertContext.state!=='running'||(kind!=='precious'&&kind!=='ferrous'))return;
 const ac=s.alertContext,now=ac.currentTime;
 const tones=kind==='precious'?[{f:740,t:0},{f:988,t:.17}]:[{f:392,t:0},{f:262,t:.17}];
 tones.forEach(({f,t})=>{const osc=ac.createOscillator(),gain=ac.createGain(),start=now+t,duration=.115;
  osc.type='sine';osc.frequency.setValueAtTime(f,start);
  gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.16,start+.012);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
  osc.connect(gain);gain.connect(ac.destination);osc.start(start);osc.stop(start+duration+.015);
 });
}
async function toggleAlert(){
 if(s.alertEnabled){s.alertEnabled=false;$('hudAlertToggle').setAttribute('aria-pressed','false');$('hudAlertToggle').textContent='التنبيه الصوتي: متوقف';$('hudAlertToggle').classList.remove('is-alert-on');status('تم إيقاف التنبيه الصوتي.');return;}
 try{
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw new Error('الصوت غير مدعوم في هذا المتصفح.');
  if(!s.alertContext)s.alertContext=new AC();
  if(s.alertContext.state==='suspended')await s.alertContext.resume();
  if(s.alertContext.state!=='running')throw new Error('تعذر تفعيل الصوت؛ تحقق من إعدادات الصوت في الهاتف.');
  s.alertEnabled=true;$('hudAlertToggle').setAttribute('aria-pressed','true');$('hudAlertToggle').textContent='التنبيه الصوتي: مفعّل';$('hudAlertToggle').classList.add('is-alert-on');
  status('التنبيه الصوتي مفعّل: نغمة مميزة للثمين وأخرى للحديدي، ولا يصدر تنبيه داخل السماحية.');
  if(s.kind!=='balanced')playAlert(s.kind);
 }catch(e){s.alertEnabled=false;$('hudAlertToggle').setAttribute('aria-pressed','false');$('hudAlertToggle').textContent='التنبيه الصوتي: متوقف';status(e.message||'تعذر تفعيل التنبيه الصوتي.');}
}


function drawWaterfall(c,w,h,now){
 const x=w*.07,y=h*.19,pw=w*.86,ph=h*.52,topBand=h*.12,bottomBand=h*.16;
 c.fillStyle='rgba(10,14,18,.38)';c.fillRect(x,y,pw,ph);
 c.strokeStyle='rgba(160,198,194,.22)';c.lineWidth=1;c.strokeRect(x,y,pw,ph);
 c.textAlign='start';c.fillStyle='#eaf8f4';c.font='700 '+Math.max(13,h*.032)+'px ui-monospace,monospace';
 c.fillText('Δf '+(s.delta===null?'--':(s.delta>=0?'+':'')+fmt(s.delta,2))+' Hz',x+8,h*.105);
 c.textAlign='end';c.fillStyle='#a9c3c0';c.font=Math.max(10,h*.023)+'px system-ui';
 c.fillText('الاستقرار '+Math.round(s.stability)+'%  ·  المرجع '+fmt(s.reference,1)+' Hz',x+pw,h*.105);
 const bw=Math.max(1,Math.floor(pw)),bh=Math.max(1,Math.floor(ph));
 if(waterfallBuffer.width!==bw||waterfallBuffer.height!==bh){waterfallBuffer.width=bw;waterfallBuffer.height=bh;waterfallCtx.clearRect(0,0,bw,bh);}
 waterfallCtx.drawImage(waterfallBuffer,-2,0);
 waterfallCtx.fillStyle='rgba(10,14,18,.045)';waterfallCtx.fillRect(0,0,bw,bh);
 const mid=bh*.5,amp=bh*.39,points=s.history;
 if(points.length>1){
  const first=points[0].at,last=points[points.length-1].at,range=Math.max(1,last-first);
  const coords=points.map(p=>({x:clamp((p.at-first)/range,0,1)*(bw-12)+6,y:mid-clamp(p.value,-1,1)*amp,kind:p.kind}));
  let peak=coords[0];for(const p of coords)if(Math.abs(p.y-mid)>Math.abs(peak.y-mid))peak=p;
  const grad=waterfallCtx.createLinearGradient(0,0,bw,0);grad.addColorStop(0,'rgba(150,190,184,.08)');grad.addColorStop(.65,color());grad.addColorStop(1,color());
  waterfallCtx.save();waterfallCtx.lineJoin='round';waterfallCtx.lineCap='round';waterfallCtx.strokeStyle=grad;waterfallCtx.lineWidth=Math.max(2,bh*.009);waterfallCtx.shadowColor=color();waterfallCtx.shadowBlur=10;
  waterfallCtx.beginPath();coords.forEach((p,i)=>{if(i===0)waterfallCtx.moveTo(p.x,p.y);else{const prev=coords[i-1],mx=(prev.x+p.x)/2,my=(prev.y+p.y)/2;waterfallCtx.quadraticCurveTo(prev.x,prev.y,mx,my);}});const lastPoint=coords[coords.length-1];waterfallCtx.lineTo(lastPoint.x,lastPoint.y);waterfallCtx.stroke();waterfallCtx.restore();
  waterfallCtx.save();waterfallCtx.strokeStyle=color();waterfallCtx.globalAlpha=.9;waterfallCtx.lineWidth=1.5;waterfallCtx.setLineDash([4,4]);waterfallCtx.beginPath();waterfallCtx.moveTo(peak.x,peak.y-14);waterfallCtx.lineTo(peak.x,peak.y+14);waterfallCtx.stroke();waterfallCtx.setLineDash([]);waterfallCtx.fillStyle=color();waterfallCtx.beginPath();waterfallCtx.arc(peak.x,peak.y,4,0,Math.PI*2);waterfallCtx.fill();waterfallCtx.restore();
 }
 c.drawImage(waterfallBuffer,x,y,pw,ph);
 c.strokeStyle='rgba(190,220,214,.22)';c.lineWidth=1;c.setLineDash([4,6]);
 for(let i=1;i<5;i++){const yy=y+ph*i/5;c.beginPath();c.moveTo(x,yy);c.lineTo(x+pw,yy);c.stroke();}c.setLineDash([]);
 c.textAlign='center';c.fillStyle='#a9c1c0';c.font=Math.max(10,h*.022)+'px ui-monospace,monospace';
 ['0s','-2s','-4s','-6s','-8s'].forEach((v,i)=>c.fillText(v,x+pw*i/4,y+ph+18));
 c.textAlign='center';c.fillStyle=color();c.font='bold '+Math.max(15,h*.042)+'px system-ui';
 c.fillText(s.kind==='balanced'?'لا يوجد معدن':s.kind==='precious'?'بصمة هدف ثمين':'بصمة هدف حديدي',w/2,h*.84);
 c.fillStyle='#d5e8e3';c.font=Math.max(10,h*.023)+'px system-ui';
 c.fillText(s.kind==='balanced'?'قراءة مستقرة ضمن السماحية':'بصمة الهدف · Target Footprint',w/2,h*.90);
}
function drawPhase(c,w,h,now){
 const cx=w/2,cy=h*.48,box=Math.min(w*.33,h*.34),col=color();
 // Visual-only easing: the DSP strength remains untouched; the rendered object follows it continuously.
 if(!s.phaseVisual)s.phaseVisual={level:0,last:now};
 const pv=s.phaseVisual,dt=clamp((now-pv.last)/1000,0,.08);pv.last=now;
 const target=s.kind==='balanced'?0:clamp(s.strength,0,1);
 pv.level+=(target-pv.level)*(1-Math.exp(-dt*2.1));
 const level=clamp(pv.level,0,1),ease=level*level*(3-2*level);
 const project=(x,y,z,scale=1)=>({x:cx+(x-z)*.866*scale,y:cy+(x+z)*.5*scale-y*scale});
 // Transparent isometric glass cube, fixed while the metallic form grows inside it.
 const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(p=>project(p[0]*box,p[1]*box,p[2]*box));
 const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
 c.save();c.fillStyle='rgba(9,19,28,.30)';c.fillRect(w*.045,h*.04,w*.91,h*.91);
 c.beginPath();c.moveTo(v[0].x,v[0].y);[1,2,6,5].forEach(i=>c.lineTo(v[i].x,v[i].y));c.closePath();c.fillStyle='rgba(90,170,190,.035)';c.fill();
 c.strokeStyle='rgba(151,207,220,.58)';c.lineWidth=Math.max(1.3,w*.0022);
 edges.forEach(([a,b])=>{c.beginPath();c.moveTo(v[a].x,v[a].y);c.lineTo(v[b].x,v[b].y);c.stroke();});
 // Subtle floor grid inside the glass volume.
 c.strokeStyle='rgba(137,190,200,.13)';c.lineWidth=1;
 for(let i=-2;i<=2;i++){const a=project(-box,box*.78,i*box*.38),b=project(box,box*.78,i*box*.38),d=project(i*box*.38,box*.78,-box),e=project(i*box*.38,box*.78,box);c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.moveTo(d.x,d.y);c.lineTo(e.x,e.y);c.stroke();}
 // Object size and structural complexity change continuously with the measured excess.
 const radius=box*(.055+.69*ease),rot=now*.00016;
 const metallic=level>.015,alpha=clamp(level*2.8,0,1);
 const sphere=(lat,lon)=>{const yy=Math.cos(lat),rr=Math.sin(lat),xx=rr*Math.cos(lon+rot),zz=rr*Math.sin(lon+rot);return project(xx*radius,yy*radius,zz*radius);};
 if(metallic){
  c.save();c.globalAlpha=alpha;c.shadowColor=col;c.shadowBlur=5+level*19;
  // Inner luminous core and layered metallic latitude bands.
  const core=c.createRadialGradient(cx-radius*.24,cy-radius*.32,radius*.04,cx,cy,radius);
  core.addColorStop(0,'rgba(255,255,245,.92)');core.addColorStop(.18,col);core.addColorStop(.62,'rgba(91,116,117,.92)');core.addColorStop(1,'rgba(13,27,34,.98)');
  c.fillStyle=core;c.beginPath();c.arc(cx,cy,radius*.82,0,Math.PI*2);c.fill();
  c.strokeStyle=col;c.lineWidth=Math.max(1,w*.0025);c.globalAlpha=alpha*.75;
  for(let ring=1;ring<=5;ring++){const lat=-Math.PI/2+ring*Math.PI/6;c.beginPath();for(let j=0;j<=64;j++){const p=sphere(lat,j/64*Math.PI*2);if(j===0)c.moveTo(p.x,p.y);else c.lineTo(p.x,p.y);}c.stroke();}
  // Geometric meridians and faceted panels; their visibility increases smoothly.
  const meridians=6+Math.round(level*12),bands=3+Math.round(level*5);
  for(let m=0;m<meridians;m++){const lon=m/meridians*Math.PI*2;c.beginPath();for(let j=0;j<=48;j++){const p=sphere(-Math.PI/2+j/48*Math.PI,lon);if(j===0)c.moveTo(p.x,p.y);else c.lineTo(p.x,p.y);}c.stroke();}
  c.globalAlpha=alpha*(.22+.65*level);c.lineWidth=Math.max(1,w*.003);
  for(let b=0;b<bands;b++){const lat0=-Math.PI/2+(b+.5)*Math.PI/bands,lat1=-Math.PI/2+(b+1.5)*Math.PI/bands;for(let m=0;m<meridians;m++){const p1=sphere(lat0,m/meridians*Math.PI*2),p2=sphere(lat0,(m+1)/meridians*Math.PI*2),p3=sphere(lat1,(m+.5)/meridians*Math.PI*2);c.beginPath();c.moveTo(p1.x,p1.y);c.lineTo(p2.x,p2.y);c.lineTo(p3.x,p3.y);c.closePath();c.fillStyle=(b+m)%3===0?'rgba(255,226,145,.30)':(b+m)%3===1?'rgba(196,224,221,.22)':col;c.fill();c.strokeStyle='rgba(235,247,235,.55)';c.stroke();}}
  // Gold-like polygonal crown and luminous center.
  const crownR=radius*(.18+.07*level);c.fillStyle='rgba(242,220,151,.92)';c.strokeStyle='rgba(255,250,210,.9)';c.lineWidth=1.5;c.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4+rot,x=cx+Math.cos(a)*crownR,y=cy-radius*.78+Math.sin(a)*crownR*.45;if(i===0)c.moveTo(x,y);else c.lineTo(x,y);}c.closePath();c.fill();c.stroke();
  c.fillStyle='#fff8d5';c.beginPath();c.arc(cx,cy-radius*.78,Math.max(2,radius*.055),0,Math.PI*2);c.fill();
  c.restore();
 }
 // At very low deviation, the first visible form is a delicate cluster of linked particles.
 if(level<.42){const count=8+Math.round(level*24),spread=box*(.025+.12*level),nodes=[];for(let i=0;i<count;i++){const a=i*2.399963,rr=spread*(.28+.72*((i*7%count)/count)),p=project(Math.cos(a)*rr,Math.sin(a*1.7)*rr,Math.sin(a)*rr);nodes.push(p);}c.save();c.globalAlpha=1-level*.9;c.strokeStyle='rgba(212,230,220,.55)';c.fillStyle=col;for(let i=0;i<nodes.length;i++){for(let j=i+1;j<nodes.length;j++){const dx=nodes[i].x-nodes[j].x,dy=nodes[i].y-nodes[j].y;if(dx*dx+dy*dy<spread*spread*.8){c.globalAlpha=.12;c.beginPath();c.moveTo(nodes[i].x,nodes[i].y);c.lineTo(nodes[j].x,nodes[j].y);c.stroke();}}c.globalAlpha=.8;c.beginPath();c.arc(nodes[i].x,nodes[i].y,Math.max(1.5,w*.0025),0,Math.PI*2);c.fill();}c.restore();}
 // Soft orbit rings and sparks appear progressively at higher signal strength.
 if(level>.48){c.save();c.globalAlpha=(level-.48)*.75;c.strokeStyle=col;c.lineWidth=1.4;c.shadowColor=col;c.shadowBlur=10;for(let i=0;i<3;i++){c.beginPath();c.ellipse(cx,cy,radius*(1.12+i*.11),radius*(.28+i*.04),i*.7+rot,0,Math.PI*2);c.stroke();}for(let i=0;i<Math.round(level*22);i++){const a=i*2.4+rot*2,rr=radius*(1.15+(i%4)*.12);c.fillStyle=col;c.beginPath();c.arc(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr*.48,1+(i%3)*.45,0,Math.PI*2);c.fill();}c.restore();}
 c.textAlign='center';c.fillStyle=col;c.font='700 '+Math.max(15,h*.034)+'px system-ui';c.fillText(s.kind==='balanced'?'لا يوجد معدن':s.kind==='precious'?'معدن ثمين':'معدن حديدي',cx,h*.87);
 c.fillStyle='#d7e8e4';c.font=Math.max(10,h*.022)+'px system-ui';c.fillText('تشكّل المجسم حسب انحراف التردد · '+Math.round(level*100)+'%',cx,h*.92);
}
function drawPinpoint(c,w,h,now){
 const cx=w/2,cy=h*.43,r=Math.min(w*.235,h*.205),locked=s.kind!=='balanced'&&Math.abs(s.slope)<1.5&&s.stability>90;
 c.fillStyle='rgba(10,14,18,.42)';c.fillRect(w*.055,h*.055,w*.89,h*.89);
 c.textAlign='center';c.fillStyle=color();c.font='bold '+Math.max(15,h*.038)+'px system-ui';
 c.fillText(locked?'قفل الهدف: فوق المركز تماماً':s.kind==='balanced'?'البحث نشط (Scanning...)':'تم رصد انحراف عن المرجع',cx,h*.115);
 // Slim symmetric slope gauges, centered at the neutral baseline.
 const barTop=h*.25,barBottom=h*.61,barH=barBottom-barTop,barW=Math.max(8,w*.022),left=w*.105,right=w*.873,midY=(barTop+barBottom)/2;
 [left,right].forEach((x,i)=>{c.fillStyle='rgba(22,38,48,.72)';c.fillRect(x,barTop,barW,barH);c.strokeStyle='rgba(176,207,204,.65)';c.lineWidth=1;c.strokeRect(x,barTop,barW,barH);c.strokeStyle='rgba(190,220,214,.45)';c.beginPath();c.moveTo(x-4,midY);c.lineTo(x+barW+4,midY);c.stroke();const amount=clamp(Math.abs(s.slope)/Math.max(2,span()),0,1)*(barH*.46);c.fillStyle=color();if(s.slope>=0)c.fillRect(x+2,midY-amount,barW-4,amount);else c.fillRect(x+2,midY,barW-4,amount);c.fillStyle=color();c.beginPath();const direction=s.slope>=0?-1:1;c.moveTo(x+barW/2,midY+direction*(amount+5));c.lineTo(x+2,midY+direction*(amount+12));c.lineTo(x+barW-2,midY+direction*(amount+12));c.closePath();c.fill();});
 // Targeting rings contract inward on lock; inward arrows and PEAK point mark the center.
 for(let i=1;i<=4;i++){const rr=r*(locked?.22+i*.145:i*.25);c.beginPath();c.arc(cx,cy,rr,0,Math.PI*2);c.strokeStyle=locked?color():'rgba(165,194,193,'+(0.18+i*.065)+')';c.lineWidth=locked?Math.max(2,w*.004):1.5;c.stroke();}
 c.strokeStyle=locked?color():'rgba(198,224,218,.58)';c.lineWidth=1.5;c.beginPath();c.moveTo(cx-r*1.08,cy);c.lineTo(cx-r*.48,cy);c.moveTo(cx+r*1.08,cy);c.lineTo(cx+r*.48,cy);c.moveTo(cx,cy-r*1.08);c.lineTo(cx,cy-r*.48);c.moveTo(cx,cy+r*1.08);c.lineTo(cx,cy+r*.48);c.stroke();
 const arrow=(ax,ay,bx,by)=>{c.beginPath();c.moveTo(ax,ay);c.lineTo(bx,by);c.stroke();const a=Math.atan2(by-ay,bx-ax),z=7;c.beginPath();c.moveTo(bx,by);c.lineTo(bx-z*Math.cos(a-.55),by-z*Math.sin(a-.55));c.lineTo(bx-z*Math.cos(a+.55),by-z*Math.sin(a+.55));c.closePath();c.fill();};
 c.save();c.strokeStyle=color();c.fillStyle=color();c.lineWidth=2;const d=r*.48;arrow(cx-d*1.55,cy-d*1.1,cx-d*.35,cy-d*.25);arrow(cx+d*1.55,cy-d*1.1,cx+d*.35,cy-d*.25);arrow(cx-d*1.55,cy+d*1.1,cx-d*.35,cy+d*.25);arrow(cx+d*1.55,cy+d*1.1,cx+d*.35,cy+d*.25);c.shadowColor=color();c.shadowBlur=locked?18:8;c.beginPath();c.arc(cx,cy,locked?5:3.5,0,Math.PI*2);c.fill();c.restore();
 c.fillStyle='#d8f8ec';c.font='700 '+Math.max(9,h*.019)+'px ui-monospace,monospace';c.fillText('PEAK',cx,cy-r*.12);
 // Peak Hold is a dedicated strip; bell curve occupies a separate lower band.
 const px=w*.18,py=h*.70,pw=w*.64,ph=h*.035;c.fillStyle='rgba(23,40,48,.72)';c.fillRect(px,py,pw,ph);c.strokeStyle='rgba(176,207,204,.5)';c.strokeRect(px,py,pw,ph);c.fillStyle=color();c.fillRect(px,py,pw*clamp(s.peakHold/Math.max(1,span()),0,1),ph);
 c.fillStyle='#d7e9e4';c.font=Math.max(10,h*.021)+'px ui-monospace,monospace';c.fillText('Peak Hold '+fmt(s.peakHold,1)+' Hz',cx,py-7);
 const gx=cx,gy=h*.85,gw=w*.42,gh=h*.075;c.strokeStyle='rgba(160,195,194,.72)';c.lineWidth=1.8;c.beginPath();for(let i=0;i<=48;i++){const q=-2+i/12,xx=gx-gw/2+(i/48)*gw,yy=gy-gh*Math.exp(-q*q/.5);if(i===0)c.moveTo(xx,yy);else c.lineTo(xx,yy);}c.stroke();
 c.fillStyle=locked?color():'#a9c1c0';c.font='600 '+Math.max(10,h*.022)+'px system-ui';c.fillText('الميل: '+fmt(s.slope,2)+' Hz/s  ·  الاستقرار '+Math.round(s.stability)+'%',cx,h*.96);
}

function drawArchitect(c,w,h){
 const mid=w/2,y=h*.59,half=w*.42,scale=Math.max(1,span()),zone=clamp(tol()/scale*half,7,half*.28),reach=s.strength*half*.9;
 c.textAlign='center';c.fillStyle=color();c.font='bold '+Math.max(19,h*.065)+'px system-ui';c.fillText(label(),mid,h*.25);
 c.fillStyle='#eaf8f4';c.font='700 '+Math.max(14,h*.038)+'px ui-monospace,monospace';c.fillText(s.delta===null?'Δf -- Hz':(s.delta>=0?'+':'')+fmt(s.delta,2)+' Hz',mid,h*.36);
 c.fillStyle='rgba(8,20,26,.95)';c.fillRect(w*.07,y-h*.075,w*.86,h*.15);
 c.fillStyle='rgba(142,178,178,.3)';c.fillRect(mid-zone,y-h*.075,zone*2,h*.15);
 c.strokeStyle='rgba(221,244,238,.8)';c.lineWidth=Math.max(2,h*.006);c.beginPath();c.moveTo(mid,y-h*.12);c.lineTo(mid,y+h*.12);c.stroke();
 if(s.kind!=='balanced'&&reach>0){const dir=s.delta*(s.invert?-1:1)>0?1:-1,x2=mid+dir*reach,x=Math.min(mid,x2),width=Math.abs(x2-mid);c.save();glow(c,color());c.fillStyle=color();c.fillRect(x,y-h*.065,Math.max(5,width),h*.13);c.restore();c.fillStyle=color();c.beginPath();c.arc(x2,y,h*.025,0,Math.PI*2);c.fill();}
 c.fillStyle='#d5e8e3';c.font='600 '+Math.max(11,h*.026)+'px system-ui';c.fillText('نطاق السماحية ±'+fmt(tol(),1)+' Hz',mid,y+h*.18);
}
function drawRadar(c,w,h,now){
 const cx=w/2,cy=h*.75,r=Math.min(w*.37,h*.58),start=Math.PI,end=2*Math.PI;
 c.textAlign='center';c.fillStyle=color();c.font='bold '+Math.max(19,h*.065)+'px system-ui';c.fillText(label(),cx,h*.2);
 c.fillStyle='#eaf8f4';c.font='700 '+Math.max(13,h*.034)+'px ui-monospace,monospace';c.fillText(s.delta===null?'Δf -- Hz':(s.delta>=0?'+':'')+fmt(s.delta,2)+' Hz',cx,h*.29);
 c.lineWidth=Math.max(7,w*.014);c.strokeStyle='rgba(124,171,172,.34)';c.beginPath();c.arc(cx,cy,r,start,end);c.stroke();
 for(let k=1;k<=3;k++){c.beginPath();c.arc(cx,cy,r*k/4,start,end);c.strokeStyle='rgba(95,148,151,.25)';c.lineWidth=Math.max(2,w*.003);c.stroke();}
 const signed=s.delta===null?0:s.delta*(s.invert?-1:1),angle=Math.PI+clamp(signed/Math.max(1,span()),-1,1)*Math.PI,pulse=1+Math.sin(now/180)*.08;
 c.save();glow(c,color());c.strokeStyle=color();c.lineWidth=Math.max(10,w*.022);c.lineCap='round';c.beginPath();c.arc(cx,cy,r,start,angle,false);c.stroke();c.fillStyle=color();c.beginPath();c.arc(cx+Math.cos(angle)*r,cy+Math.sin(angle)*r,Math.max(8,w*.018)*pulse,0,Math.PI*2);c.fill();c.restore();
 c.fillStyle='rgba(6,17,23,.97)';c.beginPath();c.arc(cx,cy,r*.34,0,Math.PI*2);c.fill();c.strokeStyle=color();c.lineWidth=4;c.stroke();
 c.fillStyle='#e4f4ed';c.font='700 '+Math.max(14,h*.045)+'px ui-monospace,monospace';c.fillText(fmt(s.reference,1),cx,cy-2);
 c.fillStyle='#8eaaa9';c.font=Math.max(10,h*.025)+'px system-ui';c.fillText('المرجع Hz',cx,cy+h*.06);
}
function drawTerrain(c,w,h,now){
 const base=h*.78,cols=28,gap=w*.012,bw=(w-gap*(cols+1))/cols;
 c.textAlign='center';c.fillStyle=color();c.font='bold '+Math.max(19,h*.065)+'px system-ui';c.fillText(label(),w/2,h*.19);
 c.fillStyle='#eaf8f4';c.font='700 '+Math.max(13,h*.034)+'px ui-monospace,monospace';c.fillText(s.delta===null?'Δf -- Hz':(s.delta>=0?'+':'')+fmt(s.delta,2)+' Hz',w/2,h*.28);
 for(let i=0;i<cols;i++){
  const wave=(Math.sin(i*.55+now/480)*.25+.35),height=h*(.12+.48*s.strength*wave),x=gap+i*(bw+gap),y=base-height;
  c.save();glow(c,color());c.fillStyle=color();c.globalAlpha=.72+.25*wave;c.fillRect(x,y,bw,height);c.restore();
  c.fillStyle='rgba(235,255,250,.42)';c.fillRect(x,y,bw,Math.max(3,h*.009));
 }
 c.fillStyle='rgba(7,18,24,.85)';c.fillRect(w*.08,h*.84,w*.84,h*.045);
 c.fillStyle=color();c.fillRect(w*.08,h*.84,w*.84*s.strength,h*.045);
}
function frame(now){
 s.raf=requestAnimationFrame(frame);const interval=s.camera?33:100;if(now-s.lastDraw<interval)return;s.lastDraw=now;resize();
 const w=canvas.width,h=canvas.height,c=ctx;c.clearRect(0,0,w,h);
 c.save();c.strokeStyle='rgba(90,163,154,.22)';c.lineWidth=1;c.strokeRect(w*.025,h*.06,w*.95,h*.88);
 if(s.layout==='architect')drawArchitect(c,w,h);else if(s.layout==='radar')drawRadar(c,w,h,now);else if(s.layout==='terrain')drawTerrain(c,w,h,now);else if(s.layout==='waterfall')drawWaterfall(c,w,h,now);else if(s.layout==='phase')drawPhase(c,w,h,now);else drawPinpoint(c,w,h,now);
 c.restore();
}
async function toggleCamera(){
 if(s.camera){s.stream.getTracks().forEach(t=>t.stop());s.stream=null;$('hudCameraVideo').srcObject=null;s.camera=false;$('hudCameraToggle').textContent='تشغيل الكاميرا';$('hudCameraState').textContent='الكاميرا متوقفة';document.querySelector('.hud-stage').classList.remove('camera-on');$('hudCameraPlaceholder').hidden=false;return;}
 try{status('جارٍ تشغيل الكاميرا...');s.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:360},frameRate:{ideal:30,max:30}},audio:false});const v=$('hudCameraVideo');v.srcObject=s.stream;await v.play();s.camera=true;$('hudCameraToggle').textContent='إطفاء الكاميرا';$('hudCameraState').textContent='الكاميرا تعمل · 640×360 تقريباً';document.querySelector('.hud-stage').classList.add('camera-on');$('hudCameraPlaceholder').hidden=true;status('الكاميرا تعمل مستقلة عن تحليل الصوت.');}
 catch(e){s.stream=null;status('تعذر تشغيل الكاميرا: '+(e.message||e));}
}
function step(id,amount,min,max,precision){const el=$(id);el.value=String(clamp(Number(el.value)+amount,min,max));if(id==='hudTolerance'){$('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';}else{$('hudSensitivityValue').textContent=fmt(span(),0)+' Hz';}analyze();}
function bind(){
 document.querySelectorAll('.hud-layout-btn').forEach(b=>b.addEventListener('click',()=>setLayout(b.dataset.layout)));
 $('hudCameraToggle').addEventListener('click',toggleCamera);
 $('hudAlertToggle').addEventListener('click',toggleAlert);
 $('hudSetReference').addEventListener('click',()=>{if(Number.isFinite(s.current)){s.reference=s.current;analyze();status('تم تعيين المرجع عند '+fmt(s.reference,2)+' Hz.');}});
 $('hudInvert').addEventListener('click',()=>{s.invert=!s.invert;$('hudInvert').setAttribute('aria-pressed',String(s.invert));$('hudInvert').textContent='عكس القطبية: '+(s.invert?'مفعّل':'متوقف');analyze();});
 $('hudTolerance').addEventListener('input',()=>{$('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';analyze();});
 $('hudToleranceMinus').addEventListener('click',()=>step('hudTolerance',-.1,0,100,1));
 $('hudTolerancePlus').addEventListener('click',()=>step('hudTolerance',.1,0,100,1));
 $('hudSensitivityMinus').addEventListener('click',()=>step('hudSensitivity',-5,10,200,0));
 $('hudSensitivityPlus').addEventListener('click',()=>step('hudSensitivity',5,10,200,0));
 $('hudSensitivity').addEventListener('input',()=>{$('hudSensitivityValue').textContent=fmt(span(),0)+' Hz';analyze();});
 window.addEventListener('hud-audio-analysis',e=>{const a=e.detail||{};if(a.hasSignal&&Number.isFinite(a.frequency)){s.current=a.frequency;s.confidence=a.confidence||0;analyze();$('hudSetReference').disabled=false;}else{s.current=null;s.delta=null;s.kind='balanced';s.strength=0;s.velocity=0;s.stability=0;s.deltaNorm=0;s.lastMetricAt=0;s.lastMetricDelta=null;s.lastAlertKind='balanced';$('hudSignalState').textContent='إشارة غير موثوقة';update();}});
 window.addEventListener('hud-audio-state',e=>{const d=e.detail||{};$('hudRunState').textContent=d.running?'التحليل يعمل':'التحليل متوقف';if(!d.running){s.current=null;s.delta=null;s.kind='balanced';s.strength=0;s.velocity=0;s.stability=0;s.deltaNorm=0;s.lastMetricAt=0;s.lastMetricDelta=null;s.lastAlertKind='balanced';s.phasePoints=[];s.history=[];update();}});
 window.addEventListener('pagehide',()=>{if(s.stream)s.stream.getTracks().forEach(t=>t.stop());if(s.alertContext)s.alertContext.close().catch(()=>{});cancelAnimationFrame(s.raf);});
 $('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';$('hudSensitivityValue').textContent=fmt(span(),0)+' Hz';$('hudToleranceValue').textContent=fmt(tol(),1)+' Hz';setLayout('architect');update();s.raf=requestAnimationFrame(frame);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();