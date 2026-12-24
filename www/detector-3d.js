/* Faceted metallic core inside a fixed transparent 3D glass cube. */
(function () {
  'use strict';

  const VERTEX = [
    'attribute vec3 aPosition;',
    'attribute vec3 aNormal;',
    'attribute vec3 aColor;',
    'uniform mat4 uMvp;',
    'uniform mat4 uModel;',
    'uniform float uScale;',
    'varying vec3 vNormal;',
    'varying vec3 vColor;',
    'void main(){',
    '  vNormal=normalize((uModel*vec4(aNormal,0.0)).xyz);',
    '  vColor=aColor;',
    '  gl_Position=uMvp*vec4(aPosition*uScale,1.0);',
    '  gl_PointSize=5.0;',
    '}'
  ].join('\n');
  const FRAGMENT = [
    'precision mediump float;',
    'uniform vec3 uTint;',
    'uniform float uTintMix;',
    'varying vec3 vNormal;',
    'varying vec3 vColor;',
    'void main(){',
    '  vec3 n=normalize(vNormal);',
    '  vec3 lightDir=normalize(vec3(-0.45,0.8,0.55));',
    '  float diffuse=max(dot(n,lightDir),0.0);',
    '  float rim=pow(1.0-abs(n.z),2.0);',
    '  vec3 metal=vColor*(0.30+0.78*diffuse)+vColor*rim*0.32;',
    '  metal=mix(metal,metal*uTint,uTintMix);',
    '  gl_FragColor=vec4(metal,1.0);',
    '}'
  ].join('\n');

  function normalize(v){const n=Math.hypot(v[0],v[1],v[2])||1;return [v[0]/n,v[1]/n,v[2]/n];}
  function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function sub(a,b){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
  function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
  function mul(a,b){
    const o=new Float32Array(16);
    for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}
    return o;
  }
  function perspective(f,a,n,f2){const t=1/Math.tan(f/2),q=1/(n-f2);return new Float32Array([t/a,0,0,0,0,t,0,0,0,0,(f2+n)*q,-1,0,0,2*f2*n*q,0]);}
  function lookAt(e,c,u){
    const z=normalize(sub(e,c)),x=normalize(cross(u,z)),y=cross(z,x);
    return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,e),-dot(y,e),-dot(z,e),1]);
  }
  function rotateY(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]);}
  function rotateX(a){const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]);}

  function makePanels(lat=9,lon=14,includeBands=true){
    const positions=[],normals=[],colors=[];
    const point=(r,theta,phi)=>[r*Math.sin(theta)*Math.cos(phi),r*Math.cos(theta),r*Math.sin(theta)*Math.sin(phi)];
    const palette=[[0.58,0.67,0.72],[0.78,0.69,0.43],[0.43,0.55,0.61],[0.82,0.78,0.62]];
    function tri(a,b,c,color){
      const n=normalize(cross(sub(b,a),sub(c,a)));
      for(const p of [a,b,c]){positions.push(...p);normals.push(...n);colors.push(...color);}
    }
    // A continuous faceted metal core, with individually bevelled triangular plates.
    for(let y=0;y<lat;y++){
      const t0=0.12+(y/lat)*(Math.PI-0.24),t1=0.12+((y+1)/lat)*(Math.PI-0.24);
      for(let x=0;x<lon;x++){
        const p0=(x/lon)*Math.PI*2,p1=((x+1)/lon)*Math.PI*2;
        const a=point(.82,t0,p0),b=point(.82,t0,p1),c=point(.82,t1,p1),d=point(.82,t1,p0);
        const center=normalize([a[0]+b[0]+c[0]+d[0],a[1]+b[1]+c[1]+d[1],a[2]+b[2]+c[2]+d[2]]);
        const color=palette[(x*3+y*5)%palette.length];
        const inset=point(.86,Math.acos(Math.max(-1,Math.min(1,center[1]))),Math.atan2(center[2],center[0]));
        const inner=[inset[0]*.88,inset[1]*.88,inset[2]*.88];
        // Raised bevel around each panel and a smaller inset face.
        tri(a,b,inner,color);tri(b,c,inner,color);tri(c,d,inner,color);tri(d,a,inner,color);
        const highlight=palette[(x+y+1)%palette.length];
        tri(a,inner,b,highlight);tri(c,inner,d,highlight);
      }
    }
    // Three narrow equatorial armour bands make the object read as a machined artefact.
    for(let band=0;includeBands && band<3;band++){
      const theta=Math.PI*(0.34+band*0.16),r=.89-band*.018;
      for(let i=0;i<lon;i++){
        const p0=i/lon*Math.PI*2,p1=(i+1)/lon*Math.PI*2;
        const q0=point(r,theta,p0),q1=point(r,theta,p1);
        const q2=point(r,theta+.035,p1),q3=point(r,theta+.035,p0);
        const col=band===1?[0.88,0.78,0.49]:[0.52,0.62,0.68];
        tri(q0,q1,q2,col);tri(q0,q2,q3,col);
      }
    }
    return {positions:new Float32Array(positions),normals:new Float32Array(normals),colors:new Float32Array(colors)};
  }

  function makeParticles(){
    const positions=[],normals=[],colors=[];
    const palette=[[0.62,0.78,0.84],[0.84,0.72,0.48],[0.48,0.62,0.70]];
    for(let i=0;i<7;i++){
      const y=1-(2*(i+.5)/7),r=Math.sqrt(1-y*y),a=i*2.399963229728653;
      positions.push(r*Math.cos(a)*.82,y*.82,r*Math.sin(a)*.82);
      normals.push(0,1,0);colors.push(...palette[i%palette.length]);
    }
    return {positions:new Float32Array(positions),normals:new Float32Array(normals),colors:new Float32Array(colors)};
  }

  function makeCubeEdges(){
    const s=1.18,verts=[];
    const corners=[];
    for(let x of [-s,s])for(let y of [-s,s])for(let z of [-s,s])corners.push([x,y,z]);
    const edges=[[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]];
    edges.forEach(([a,b])=>verts.push(...corners[a],...corners[b]));
    return new Float32Array(verts);
  }

  class Renderer{
    constructor(canvas){
      this.canvas=canvas;this.gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,powerPreference:'low-power'});
      if(!this.gl)throw new Error('WebGL unavailable');
      const gl=this.gl;
      const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
      this.program=gl.createProgram();gl.attachShader(this.program,shader(gl.VERTEX_SHADER,VERTEX));gl.attachShader(this.program,shader(gl.FRAGMENT_SHADER,FRAGMENT));gl.linkProgram(this.program);
      if(!gl.getProgramParameter(this.program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(this.program));
      this.loc={p:gl.getAttribLocation(this.program,'aPosition'),n:gl.getAttribLocation(this.program,'aNormal'),c:gl.getAttribLocation(this.program,'aColor'),m:gl.getUniformLocation(this.program,'uMvp'),model:gl.getUniformLocation(this.program,'uModel'),tint:gl.getUniformLocation(this.program,'uTint'),mix:gl.getUniformLocation(this.program,'uTintMix'),scale:gl.getUniformLocation(this.program,'uScale')};
      const stageMeshes=[makeParticles(),makePanels(3,5,false),makePanels(4,7,false),makePanels(5,9,false),makePanels(6,10,true),makePanels(7,12,true),makePanels(9,14,true)];
      this.levels=stageMeshes.map((mesh,index)=>{
        const buffers={};
        for(const key of ['positions','normals','colors']){const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,mesh[key],gl.STATIC_DRAW);buffers[key]=b;}
        return {buffers,count:mesh.positions.length/3,primitive:index===0?gl.POINTS:gl.TRIANGLES};
      });
      this.edgeBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.edgeBuffer);gl.bufferData(gl.ARRAY_BUFFER,makeCubeEdges(),gl.STATIC_DRAW);
      this.rotation=0;this.running=true;this.frame=0;this.activeStage=0;this.targetStage=0;this.growth=0;this.targetGrowth=0;
      this.targetTint=[0.68,0.9,1.0];this.tint=[0.68,0.9,1.0];this.tintMix=0.78;this.targetMix=.78;
      gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      this.draw=this.draw.bind(this);this.frame=requestAnimationFrame(this.draw);
    }
    setResponse(diff,strength,isBalanced){
      const amount=Number.isFinite(strength)?Math.max(0,Math.min(100,strength)):0;
      if(isBalanced||!Number.isFinite(diff)||amount<=0){this.targetGrowth=0;this.targetStage=0;return;}
      this.targetGrowth=amount;
      this.targetStage=Math.max(1,Math.min(7,Math.ceil(amount/100*7)));
      if(diff>0){this.targetTint=[0.22,1.0,0.42];this.targetMix=.92;}
      else{this.targetTint=[1.0,.58,.16];this.targetMix=.92;}
    }
    resize(){
      const dpr=Math.min(2,window.devicePixelRatio||1),w=Math.max(1,Math.floor(this.canvas.clientWidth*dpr)),h=Math.max(1,Math.floor(this.canvas.clientHeight*dpr));
      if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;}
      this.gl.viewport(0,0,w,h);return w/h;
    }
    draw(){
      if(!this.running)return;
      const gl=this.gl,aspect=this.resize();this.rotation+=.0022;
      this.growth+=(this.targetGrowth-this.growth)*.14;
      if(this.targetStage!==this.activeStage)this.activeStage=this.targetStage;
      for(let i=0;i<3;i++)this.tint[i]+=(this.targetTint[i]-this.tint[i])*.12;
      this.tintMix+=(this.targetMix-this.tintMix)*.12;
      const projection=perspective(.78,aspect,.1,30),view=lookAt([0,1.85,4.6],[0,0,0],[0,1,0]);
      const model=mul(rotateY(this.rotation),rotateX(-.12)),mvp=mul(projection,mul(view,model));
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(this.program);
      gl.uniformMatrix4fv(this.loc.m,false,mvp);gl.uniformMatrix4fv(this.loc.model,false,model);gl.uniform3fv(this.loc.tint,this.tint);gl.uniform1f(this.loc.mix,this.tintMix);
      const level=this.levels[Math.max(0,this.activeStage-1)];
      const scales=[.14,.27,.40,.54,.68,.83,1.0];
      gl.uniform1f(this.loc.scale,this.activeStage?scales[this.activeStage-1]*(.78+.22*this.growth/100):0);
      if(this.activeStage>0&&this.growth>.35){
        const bind=(name,loc)=>{gl.bindBuffer(gl.ARRAY_BUFFER,level.buffers[name]);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);};
        bind('positions',this.loc.p);bind('normals',this.loc.n);bind('colors',this.loc.c);
        gl.drawArrays(level.primitive,0,level.count);
      }
      // The transparent cube is a fixed cyan glass outline; only the inner metal changes colour.
      gl.disableVertexAttribArray(this.loc.n);gl.disableVertexAttribArray(this.loc.c);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.edgeBuffer);gl.enableVertexAttribArray(this.loc.p);gl.vertexAttribPointer(this.loc.p,3,gl.FLOAT,false,0,0);
      gl.uniformMatrix4fv(this.loc.m,false,mvp);gl.uniformMatrix4fv(this.loc.model,false,model);
      gl.uniform3fv(this.loc.tint,[.42,.82,1.0]);gl.uniform1f(this.loc.mix,0);gl.uniform1f(this.loc.scale,1);
      gl.lineWidth(1.5);gl.drawArrays(gl.LINES,0,24);
      this.frame=requestAnimationFrame(this.draw);
    }
    destroy(){this.running=false;if(this.frame)cancelAnimationFrame(this.frame);const gl=this.gl;this.levels.forEach(level=>Object.values(level.buffers).forEach(b=>gl.deleteBuffer(b)));gl.deleteBuffer(this.edgeBuffer);gl.deleteProgram(this.program);}
  }
  window.Detector3D={create(canvas){return new Renderer(canvas);}};
})();
