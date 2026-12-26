'use strict';
self.onmessage = (event) => {
  const data = event.data || {};
  if (data.type !== 'analyze') return;
  try {
    const { pixels, width, height, roi, mode } = data;
    const x0 = Math.max(0, Math.floor(roi.x * width));
    const y0 = Math.max(0, Math.floor(roi.y * height));
    const rw = Math.max(8, Math.min(width - x0, Math.floor(roi.w * width)));
    const rh = Math.max(16, Math.min(height - y0, Math.floor(roi.h * height)));
    const row = new Float32Array(rh);
    for (let y=0;y<rh;y++) {
      let sum=0,count=0;
      const yy=y0+y;
      for(let x=x0;x<x0+rw;x+=2){
        const p=(yy*width+x)*4;
        sum += (pixels[p]*0.2126 + pixels[p+1]*0.7152 + pixels[p+2]*0.0722);
        count++;
      }
      row[y]=sum/Math.max(1,count);
    }
    if(mode==='led'){
      let mean=0; for(const v of row) mean+=v; mean/=row.length;
      const centered=new Float32Array(rh);
      let energy=0;
      for(let i=0;i<rh;i++){ centered[i]=row[i]-mean; energy+=centered[i]*centered[i]; }
      if(energy<1){ self.postMessage({ok:false,reason:'weak_spatial_signal',confidence:0}); return; }
      const minLag=2, maxLag=Math.min(Math.floor(rh/3),160);
      let bestLag=0,best=-1,second=-1;
      for(let lag=minLag;lag<=maxLag;lag++){
        let sum=0,n=0;
        for(let i=0;i<rh-lag;i++){sum+=centered[i]*centered[i+lag];n++;}
        const score=sum/Math.max(1,n);
        if(score>best){second=best;best=score;bestLag=lag;} else if(score>second) second=score;
      }
      const norm=energy/rh;
      const confidence=Math.max(0,Math.min(1,(best/Math.max(0.0001,norm))*1.15));
      if(bestLag<2 || confidence<0.10){self.postMessage({ok:false,reason:'no_stripes',confidence});return;}
      self.postMessage({ok:true,periodRows:bestLag,confidence,mode:'led'});
      return;
    }
    if(mode==='display'){
      // Local seven-segment OCR. The ROI is divided into six equal digit cells.
      const patterns={119:'0',36:'1',93:'2',109:'3',46:'4',107:'5',123:'6',37:'7',127:'8',111:'9'};
      const digits=[];
      for(let d=0;d<6;d++){
        const xa=Math.floor(d*rw/6), xb=Math.floor((d+1)*rw/6);
        const cw=xb-xa, cy=(rh-1)/2;
        const boxes=[[.22,.04,.78,.16],[.72,.12,.92,.48],[.72,.53,.92,.88],[.22,.82,.78,.96],[.08,.53,.28,.88],[.08,.12,.28,.48],[.22,.43,.78,.57]];
        let mask=0;
        boxes.forEach((b,i)=>{
          let sum=0,n=0;
          const sx=xa+Math.floor(b[0]*cw), ex=xa+Math.max(1,Math.floor(b[2]*cw));
          const sy=Math.floor(b[1]*rh), ey=Math.max(sy+1,Math.floor(b[3]*rh));
          for(let y=sy;y<ey;y+=2) for(let x=sx;x<ex;x+=2){sum+=row[y];n++;}
          const avg=sum/Math.max(1,n);
          if(avg>115) mask|=(1<<i);
        });
        if(patterns[mask]) digits.push(patterns[mask]);
      }
      const rawReading=digits.length?Number(digits.join('')):null;
      self.postMessage({ok:rawReading!==null,rawReading,confidence:digits.length/6,mode:'display',reason:rawReading===null?'seven-segment OCR could not decode this display': ''});
      return;
    }
    if(mode==='gauge'){
      // Detect a high-contrast needle extending from the ROI centre.
      const cx=rw/2, cy=rh/2, maxR=Math.min(rw,rh)*0.43;
      let bestAngle=null,bestScore=0;
      for(let deg=-150;deg<=150;deg+=1){
        const rad=deg*Math.PI/180; let score=0;
        for(let r=maxR*.18;r<maxR;r+=2){
          const x=Math.round(cx+Math.cos(rad)*r), y=Math.round(cy-Math.sin(rad)*r);
          if(x<0||x>=rw||y<0||y>=rh)continue;
          score+=row[y];
        }
        if(score>bestScore){bestScore=score;bestAngle=deg;}
      }
      const confidence=bestAngle===null?0:Math.min(1,bestScore/(Math.max(1,maxR)*150));
      self.postMessage({ok:bestAngle!==null,angleDegrees:bestAngle,confidence,mode:'gauge',reason:'needle angle'});
      return;
    }
    self.postMessage({ok:false,reason:'unsupported_mode',confidence:0});
  } catch(error) {
    self.postMessage({ok:false,reason:String(error&&error.message||error),confidence:0});
  }
};
