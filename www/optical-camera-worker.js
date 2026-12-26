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
      self.postMessage({ok:true,periodRows:bestLag,confidence,mode:'led',rowProfile:Array.from(row)});
      return;
    }
    if(mode==='display'){
      // Local seven-segment OCR; sample the seven segment regions in six digit cells.
      const patterns={63:'0',6:'1',91:'2',79:'3',102:'4',109:'5',125:'6',7:'7',127:'8',111:'9'};
      const boxes=[[.22,.04,.78,.16],[.72,.12,.92,.48],[.72,.53,.92,.88],[.22,.82,.78,.96],[.08,.53,.28,.88],[.08,.12,.28,.48],[.22,.43,.78,.57]];
      const sample=(xa,ya,xb,yb)=>{
        let sum=0,n=0;
        const sx=x0+Math.floor(xa),ex=x0+Math.max(Math.floor(xa)+1,Math.floor(xb));
        const sy=y0+Math.floor(ya),ey=y0+Math.max(Math.floor(ya)+1,Math.floor(yb));
        for(let y=sy;y<Math.min(y0+rh,ey);y+=2)for(let x=sx;x<Math.min(x0+rw,ex);x+=2){
          const p=(y*width+x)*4;sum+=pixels[p]*.2126+pixels[p+1]*.7152+pixels[p+2]*.0722;n++;
        }
        return sum/Math.max(1,n);
      };
      const digits=[];let decoded=0;
      for(let d=0;d<6;d++){
        const xa=d*rw/6,xb=(d+1)*rw/6,cw=xb-xa,levels=[];
        for(const b of boxes)levels.push(sample(xa+b[0]*cw,y0-y0+b[1]*rh,xa+b[2]*cw,b[3]*rh));
        const lo=Math.min(...levels),hi=Math.max(...levels),threshold=lo+(hi-lo)*.52;
        let mask=0;levels.forEach((v,i)=>{if(v>threshold)mask|=(1<<i);});
        if(patterns[mask]){digits.push(patterns[mask]);decoded++;}
      }
      const rawReading=digits.length===6?Number(digits.join('')):null;
      self.postMessage({ok:rawReading!==null,rawReading,confidence:decoded/6,mode:'display',reason:rawReading===null?'seven-segment OCR could not decode this display':''});
      return;
    }
    if(mode==='gauge'){
      // Find the darkest radial line (needle) against a brighter gauge face.
      const cx=rw/2,cy=rh/2,maxR=Math.min(rw,rh)*.43;
      let bestAngle=null,bestScore=Infinity,secondScore=Infinity;
      for(let deg=-150;deg<=150;deg+=1){
        const rad=deg*Math.PI/180;let sum=0,n=0;
        for(let r=maxR*.2;r<maxR;r+=2){
          const x=Math.round(cx+Math.cos(rad)*r),y=Math.round(cy-Math.sin(rad)*r);
          if(x<0||x>=rw||y<0||y>=rh)continue;
          const p=((y0+y)*width+(x0+x))*4;
          sum+=pixels[p]*.2126+pixels[p+1]*.7152+pixels[p+2]*.0722;n++;
        }
        const score=sum/Math.max(1,n);
        if(score<bestScore){secondScore=bestScore;bestScore=score;bestAngle=deg;}
        else if(score<secondScore)secondScore=score;
      }
      const contrast=Math.max(0,(secondScore-bestScore)/Math.max(1,secondScore));
      const confidence=Math.min(1,contrast*5);
      self.postMessage({ok:bestAngle!==null&&confidence>=.08,angleDegrees:bestAngle,confidence,mode:'gauge',reason:'needle angle'});
      return;
    }
    self.postMessage({ok:false,reason:'unsupported_mode',confidence:0});
  } catch(error) {
    self.postMessage({ok:false,reason:String(error&&error.message||error),confidence:0});
  }
};
