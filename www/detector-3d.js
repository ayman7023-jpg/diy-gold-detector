/* Lightweight, self-contained WebGL renderer for the detector's 3D response model. */
(function () {
  'use strict';

  function cross(a, b) {
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  }
  function normalize(v) {
    const length = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0]/length, v[1]/length, v[2]/length];
  }
  function subtract(a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
  function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }

  function multiply4(a, b) {
    const out = new Float32Array(16);
    for (let column=0; column<4; column++) {
      for (let row=0; row<4; row++) {
        let sum=0;
        for (let k=0; k<4; k++) sum += a[k*4+row]*b[column*4+k];
        out[column*4+row]=sum;
      }
    }
    return out;
  }

  function perspective(fov, aspect, near, far) {
    const f=1/Math.tan(fov/2), nf=1/(near-far);
    return new Float32Array([
      f/aspect,0,0,0, 0,f,0,0,
      0,0,(far+near)*nf,-1, 0,0,(2*far*near)*nf,0
    ]);
  }

  function lookAt(eye, center, up) {
    const z=normalize(subtract(eye,center)), x=normalize(cross(up,z)), y=cross(z,x);
    return new Float32Array([
      x[0],y[0],z[0],0, x[1],y[1],z[1],0,
      x[2],y[2],z[2],0, -dot(x,eye),-dot(y,eye),-dot(z,eye),1
    ]);
  }
  function rotationY(angle) {
    const c=Math.cos(angle), s=Math.sin(angle);
    return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]);
  }
  function rotationZ(angle) {
    const c=Math.cos(angle), s=Math.sin(angle);
    return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]);
  }
  function scaleY(y) {
    return new Float32Array([1,0,0,0, 0,y,0,0, 0,0,1,0, 0,0.08*(1-y),0,1]);
  }

  class Detector3DRenderer {
    constructor(canvas) {
      this.canvas=canvas;
      this.gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,powerPreference:'low-power'});
      if (!this.gl) throw new Error('WebGL is unavailable');
      this.targetHeight=1; this.currentHeight=1;
      this.targetWidth=1; this.currentWidth=1;
      this.targetTilt=0; this.currentTilt=0;
      this.targetColor=[0.18,0.72,0.92];
      this.currentColor=[0.18,0.72,0.92];
      this.rotation=0; this.running=true; this.frameHandle=0;

      this.program=this._createProgram();
      const gl=this.gl;
      this.positionLocation=gl.getAttribLocation(this.program,'aPosition');
      this.normalLocation=gl.getAttribLocation(this.program,'aNormal');
      this.mvpLocation=gl.getUniformLocation(this.program,'uMvp');
      this.modelLocation=gl.getUniformLocation(this.program,'uModel');
      this.colorLocation=gl.getUniformLocation(this.program,'uColor');

      const geometry=this._buildGeometry();
      this.vertexCount=geometry.positions.length/3;
      this.positionBuffer=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,this.positionBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(geometry.positions),gl.STATIC_DRAW);
      this.normalBuffer=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,this.normalBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(geometry.normals),gl.STATIC_DRAW);

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      this._render=this._render.bind(this);
      this.frameHandle=requestAnimationFrame(this._render);
    }

    _createProgram() {
      const gl=this.gl;
      const vertexSource=[
        'attribute vec3 aPosition;',
        'attribute vec3 aNormal;',
        'uniform mat4 uMvp;',
        'uniform mat4 uModel;',
        'varying vec3 vNormal;',
        'void main(){',
        '  vNormal=normalize((uModel*vec4(aNormal,0.0)).xyz);',
        '  gl_Position=uMvp*vec4(aPosition,1.0);',
        '}'
      ].join('\n');
      const fragmentSource=[
        'precision mediump float;',
        'uniform vec3 uColor;',
        'varying vec3 vNormal;',
        'void main(){',
        '  vec3 normal=normalize(vNormal);',
        '  vec3 lightDir=normalize(vec3(-0.45,0.8,0.55));',
        '  float diffuse=max(dot(normal,lightDir),0.0);',
        '  vec3 color=uColor*(0.22+0.72*diffuse);',
        '  gl_FragColor=vec4(color,0.94);',
        '}'
      ].join('\n');

      const compile=(type,source)=>{
        const shader=gl.createShader(type);
        gl.shaderSource(shader,source); gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
          const message=gl.getShaderInfoLog(shader)||'Shader compilation failed';
          gl.deleteShader(shader); throw new Error(message);
        }
        return shader;
      };
      const program=gl.createProgram();
      gl.attachShader(program,compile(gl.VERTEX_SHADER,vertexSource));
      gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragmentSource));
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
        throw new Error(gl.getProgramInfoLog(program)||'WebGL program link failed');
      }
      return program;
    }

    _buildGeometry() {
      const positions=[], normals=[];
      const addTriangle=(a,b,c)=>{
        const n=normalize(cross(subtract(b,a),subtract(c,a)));
        for(const p of [a,b,c]){
          positions.push(p[0],p[1],p[2]);
          normals.push(n[0],n[1],n[2]);
        }
      };

      // Circular base disk and short cylindrical wall.
      const segments=64, radius=0.84, yTop=0.12, yBottom=0.015;
      const centerTop=[0,yTop,0];
      for(let i=0;i<segments;i++){
        const a0=(i/segments)*Math.PI*2, a1=((i+1)/segments)*Math.PI*2;
        const p0=[Math.cos(a0)*radius,yTop,Math.sin(a0)*radius];
        const p1=[Math.cos(a1)*radius,yTop,Math.sin(a1)*radius];
        const q0=[p0[0],yBottom,p0[2]], q1=[p1[0],yBottom,p1[2]];
        addTriangle(centerTop,p0,p1);
        addTriangle(p0,q0,q1);
        addTriangle(p0,q1,p1);
      }

      // Arched-pyramidal shell: a round footprint, curved ribs and a raised crown.
      const levels=[
        {radius:0.82,y:0.12},{radius:0.78,y:0.40},{radius:0.66,y:0.73},
        {radius:0.48,y:1.03},{radius:0.25,y:1.29},{radius:0.06,y:1.46},{radius:0,y:1.50}
      ];
      const shellSegments=48;
      for(let level=0;level<levels.length-1;level++){
        const lower=levels[level], upper=levels[level+1];
        for(let i=0;i<shellSegments;i++){
          const a0=(i/shellSegments)*Math.PI*2, a1=((i+1)/shellSegments)*Math.PI*2;
          const ridge0=1+0.055*Math.cos(a0*8)*(1-lower.y/1.5);
          const ridge1=1+0.055*Math.cos(a1*8)*(1-lower.y/1.5);
          const p00=[Math.cos(a0)*lower.radius*ridge0,lower.y,Math.sin(a0)*lower.radius*ridge0];
          const p01=[Math.cos(a1)*lower.radius*ridge1,lower.y,Math.sin(a1)*lower.radius*ridge1];
          const p10=[Math.cos(a0)*upper.radius,upper.y,Math.sin(a0)*upper.radius];
          const p11=[Math.cos(a1)*upper.radius,upper.y,Math.sin(a1)*upper.radius];
          addTriangle(p00,p10,p11); addTriangle(p00,p11,p01);
        }
      }

      // Thin circular rim around the base.
      const outer=0.88, inner=0.80, ringY=0.13;
      for(let i=0;i<segments;i++){
        const a0=(i/segments)*Math.PI*2, a1=((i+1)/segments)*Math.PI*2;
        const o0=[Math.cos(a0)*outer,ringY,Math.sin(a0)*outer];
        const o1=[Math.cos(a1)*outer,ringY,Math.sin(a1)*outer];
        const i0=[Math.cos(a0)*inner,ringY,Math.sin(a0)*inner];
        const i1=[Math.cos(a1)*inner,ringY,Math.sin(a1)*inner];
        addTriangle(o0,i0,i1); addTriangle(o0,i1,o1);
      }
      return {positions,normals};
    }

    setResponse(signedDiff,strengthPercent,isBalanced) {
      const strength=Math.max(0,Math.min(1,Number(strengthPercent)/100||0));
      if(isBalanced){
        this.targetHeight=1; this.targetWidth=1; this.targetTilt=0; this.targetColor=[0.18,0.72,0.92];
      }else if(signedDiff>0){
        this.targetHeight=1+strength*0.62; this.targetWidth=1+strength*0.18; this.targetTilt=strength*0.38; this.targetColor=[0.08,0.95,0.34];
      }else{
        this.targetHeight=1-strength*0.40; this.targetWidth=1-strength*0.18; this.targetTilt=-strength*0.38; this.targetColor=[1.0,0.62,0.08];
      }
    }

    _resize(){
      const gl=this.gl, dpr=Math.min(2,window.devicePixelRatio||1);
      const width=Math.max(1,Math.floor(this.canvas.clientWidth*dpr));
      const height=Math.max(1,Math.floor(this.canvas.clientHeight*dpr));
      if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
      gl.viewport(0,0,width,height);
      return width/height;
    }

    _render(){
      if(!this.running)return;
      const gl=this.gl, aspect=this._resize();
      this.currentHeight+=(this.targetHeight-this.currentHeight)*0.14;
      this.currentWidth+=(this.targetWidth-this.currentWidth)*0.14;
      this.currentTilt+=(this.targetTilt-this.currentTilt)*0.14;
      for(let i=0;i<3;i++)this.currentColor[i]+=(this.targetColor[i]-this.currentColor[i])*0.09;
      this.rotation+=0.0014;

      const projection=perspective(0.78,aspect,0.1,30);
      const view=lookAt([0,2.25,4.2],[0,0.72,0],[0,1,0]);
      const responseScale=new Float32Array([
        this.currentWidth,0,0,0,
        0,this.currentHeight,0,0,
        0,0,this.currentWidth,0,
        0,0.08*(1-this.currentHeight),0,1
      ]);
      const model=multiply4(rotationY(this.rotation),multiply4(rotationZ(this.currentTilt),responseScale));
      const mvp=multiply4(projection,multiply4(view,model));

      gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.uniformMatrix4fv(this.mvpLocation,false,mvp);
      gl.uniformMatrix4fv(this.modelLocation,false,model);
      gl.uniform3fv(this.colorLocation,this.currentColor);

      gl.bindBuffer(gl.ARRAY_BUFFER,this.positionBuffer);
      gl.enableVertexAttribArray(this.positionLocation);
      gl.vertexAttribPointer(this.positionLocation,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.normalBuffer);
      gl.enableVertexAttribArray(this.normalLocation);
      gl.vertexAttribPointer(this.normalLocation,3,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.TRIANGLES,0,this.vertexCount);
      this.frameHandle=requestAnimationFrame(this._render);
    }

    destroy(){
      this.running=false;
      if(this.frameHandle)cancelAnimationFrame(this.frameHandle);
      this.gl.deleteBuffer(this.positionBuffer);
      this.gl.deleteBuffer(this.normalBuffer);
      this.gl.deleteProgram(this.program);
    }
  }

  window.Detector3D={
    create(canvas){return new Detector3DRenderer(canvas);}
  };
})();
