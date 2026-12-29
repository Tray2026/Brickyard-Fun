// Drawing the model with WebGL 2. Every element's triangles and lines live in
// shared buffers with a slot number; a small texture per view says which slots
// are hidden, selected or faded, so changing that costs nothing.

const STATE = `
uniform highp usampler2D uState; uniform uint uSkip;
uvec4 stateOf(uint s){ uint k=s&0xFFFFFFu; return texelFetch(uState, ivec2(int(k&1023u), int(k>>10)), 0); }
uniform float uDepth; // metres per unit of depth, in a flat view
// Something drawn whole is flattened just enough to lie behind the cut: depth × scale + offset, packed in its state.
float whole(float z,uvec4 st){ float d=(z+1.)*uDepth; return (d*float(st.g)/255.+float(st.b*256u+st.a)/1000.)/uDepth-1.; }`;

const FACE_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol; layout(location=2) in uint aSlot; layout(location=3) in vec4 aLook;
uniform mat4 uVP; uniform vec3 uO;${STATE}
out vec3 vP; out vec4 vN; flat out vec4 vC; flat out uint vF; flat out uint vH; flat out uint vId; uniform bool uCapV;
void main(){
  uvec4 st=stateOf(aSlot); uint fl=aSlot>>24;
  vP=aPos-uO; vN=aLook; vC=aCol; vF=st.r|((fl&128u)<<1); vH=(fl>>3)&15u; vId=(aSlot&0xFFFFFFu)+1u;
  if((st.r&144u)==16u) vC.rgb=vec3(st.gba)/255.;
  if((st.r&1u)!=0u||(!uCapV&&(fl&7u&uSkip)!=0u)){ gl_Position=vec4(2.,2.,2.,1.); return; }
  gl_Position=uVP*vec4(aPos,1.);
  if(uCapV) gl_Position.z=-.9999*gl_Position.w; else if((st.r&128u)!=0u) gl_Position.z=whole(gl_Position.z,st);
}`;

const FACE_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DShadow;
in vec3 vP; in vec4 vN; flat in vec4 vC; flat in uint vF; flat in uint vH; flat in uint vId;
uniform int uMode; uniform bool uCut,uMirror,uBoxed,uShadows,uCap,uPattern; uniform vec3 uO; uniform vec3 uPaper,uInk,uAccent,uSun,uF,uR,uU,uB0,uB1; uniform float uFar,uHatch,uPoche,uPxM,uFade;
uniform sampler2DShadow uMap; uniform mat4 uSunVP;
out vec4 o;
float bar(float c){ float w=max(fwidth(c),1e-6); return 1.-smoothstep(.45,1.25,(.5-abs(fract(c)-.5))/w); }
float rnd(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float hatch(uint h,vec2 p){
  if(h==1u) return bar((p.x+p.y)*.7071);
  if(h==2u) return max(bar((p.x+p.y)*.7071*.8),bar((p.x-p.y)*.7071*.8));
  if(h==3u){ float t=abs(fract(p.x*.55)-.5)*2.; return bar(p.y*.55+t*.8); }
  if(h==4u){ vec2 g=floor(p*.9),f=fract(p*.9)-.5; vec2 q=(vec2(rnd(g),rnd(g+7.))-.5)*.7; float w=fwidth(p.x*.9); return 1.-smoothstep(.7*w,1.5*w,length(f-q)); }
  if(h==5u||h==7u||h==9u) return bar((p.x-p.y)*.7071*.6);
  if(h==6u){ float a=(p.x+p.y)*.7071*.5; return max(bar(a),bar(a+.28))*step(.35,fract((p.x-p.y)*.13+floor(a)*.37)); }
  return 0.;
}
float seam(float c,float s){ float w=max(fwidth(c),1e-6); return 1.-smoothstep(.4,1.2,(.5-abs(fract(c/s)-.5))*s/w); }
float near(float c,float s){ return clamp(1.7-max(fwidth(c),1e-6)*6./s,0.,1.); } // patterns fade before they crowd
// Courses, boards and slates, drawn on faces from the position alone.
float pattern(uint h,vec3 p,vec3 n){
  vec3 t=abs(n.z)>.995?vec3(1.,0.,0.):normalize(vec3(-n.y,n.x,0.)), b=cross(n,t); float u=dot(p,t), v=dot(p,b);
  if(h==1u){ float r=floor(v/.075); return max(seam(v,.075),seam(u+mod(r,2.)*.1125,.225)*.8)*near(v,.075); }
  if(h==2u){ float r=floor(v/.225); return max(seam(v,.225),seam(u+mod(r,2.)*.225,.45))*near(v,.225); }
  if(h==7u) return abs(n.z)>.9?seam(p.y,.14)*near(p.y,.14):seam(v,.15)*near(v,.15);
  if(h==8u){ float r=floor(v/.25); return max(seam(v,.25),seam(u+mod(r,2.)*.15,.3)*.8)*near(v,.25); }
  if(h==9u){ float r=floor(p.y/.16); return max(seam(p.y,.16),seam(p.x+rnd(vec2(r,3.))*1.8,1.8))*near(p.y,.16); }
  if(h==10u) return max(seam(u,.6),seam(v,.6))*near(v,.6)*near(u,.6);
  if(h==11u) return seam(u,.45)*near(u,.45);
  if(h==12u){ float r=floor(v/.45); return max(seam(v,.45),seam(u+mod(r,2.)*.3,.6))*near(v,.45); }
  return 0.;
}
float lit(vec3 p,vec3 n){
  vec4 q=uSunVP*vec4(p+n*.03,1.); vec3 s=q.xyz*.5+.5; if(s.z>1.||any(lessThan(s.xy,vec2(0.)))||any(greaterThan(s.xy,vec2(1.)))) return 1.;
  float k=0.,e=1./float(textureSize(uMap,0).x); s.z-=.0006;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) k+=texture(uMap,vec3(s.xy+vec2(i,j)*e*1.2,s.z));
  return k/9.;
}
void main(){
  bool back=gl_FrontFacing==uMirror;
  if(uBoxed&&(any(lessThan(vP,uB0))||any(greaterThan(vP,uB1)))) discard;
  float d=dot(vP,uF);
  bool veil=vH==15u; if(veil&&(uCut||uMode==2)) discard; // a shape nobody knows: an outline in drawings, a breath of colour in 3D
  vec3 c=vC.rgb; float a=vC.a;
  if(uCap||(back&&(vF&384u)==0u&&(uCut||uBoxed))){ // 256: a sheet, with no inside to fill
    vec3 f=uPoche>0.?mix(uPaper,uInk,uPoche):mix(uPaper,c,.5);
    if(uPoche<=0.&&uHatch>0.&&vH>0u){ float px=uHatch*uPxM; float k=clamp((px-3.)/3.,0.,1.)*.55; f=mix(f,uInk,k*hatch(vH,vec2(dot(vP,uR),dot(vP,uU))/uHatch)); }
    if((vF&8u)!=0u) f=mix(f,uPaper,.6);
    if((vF&2u)!=0u) f=mix(f,uAccent,.45); else if((vF&4u)!=0u) f=mix(f,uAccent,.2);
    o=vec4(f,1.); return;
  }
  if(uCut&&d>uFar) discard;
  vec3 n=normalize(cross(dFdx(vP),dFdy(vP))); if(uMirror) n=-n;
  float pat=uPattern&&vH>0u?pattern(vH,vP+uO,n):0.;
  if(vN.w>.01) n=normalize(n*(1.-vN.w)+(dot(vN.xyz,n)<0.?-vN.xyz:vN.xyz)); // round where the surface is, though its triangles are flat
  if(uMode==2){ c=(vF&16u)!=0u?c:uPaper; a=1.; c=mix(c,uInk,pat*.2); }
  else if(uMode==1) c=mix(c,uInk,pat*.16);
  else {
    c*=1.-pat*.2;
    vec3 amb=mix(vec3(.53,.51,.49),vec3(.80,.825,.86),n.z*.5+.5)+.05*dot(n,-uF);
    float k=max(dot(n,uSun),0.); if(uShadows&&k>0.) k*=lit(vP,n);
    c*=amb+vec3(.40,.375,.33)*k;
    a=a<.99&&!veil?max(a,.25+.5*pow(1.-abs(dot(n,-uF)),3.)):a;
  }
  if(uFade>0.) c=mix(c,uPaper,clamp(d/uFade,0.,1.)*.55);
  if((vF&8u)!=0u) c=mix(c,uPaper,.6);
  if((vF&32u)!=0u) a*=.25;
  if((vF&2u)!=0u){ c=mix(c,uAccent,.42); a=max(a,.55); } else if((vF&4u)!=0u) c=mix(c,uAccent,.16);
  o=vec4(c*a,a);
}`;

const FACE_ID = `#version 300 es
precision highp float; precision highp int;
in vec3 vP; flat in vec4 vC; flat in uint vF; flat in uint vH; flat in uint vId;
uniform bool uCut,uMirror,uBoxed,uCap; uniform vec3 uF,uB0,uB1; uniform float uFar; out vec4 o;
void main(){
  bool back=gl_FrontFacing==uMirror;
  if(vH==15u||(uBoxed&&(any(lessThan(vP,uB0))||any(greaterThan(vP,uB1))))) discard; // what stands in it can be picked through it
  if(uCut&&(!back||(vF&256u)!=0u)&&dot(vP,uF)>uFar) discard;
  uint k=(vF&64u)!=0u&&!uCap&&!(back&&uCut)?0u:vId;
  o=vec4(float(k&255u),float((k>>8)&255u),float((k>>16)&255u),255.)/255.;
}`;

const LINE_VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aA; layout(location=1) in vec3 aB; layout(location=2) in uint aSlot; layout(location=3) in uint aOver;
uniform mat4 uVP; uniform vec3 uO,uF; uniform vec2 uRes,uZ; uniform float uW,uBias,uPix; uniform bool uPersp,uOwn,uBare,uBoxed; uniform vec3 uB1; uniform vec4 uEye;${STATE}
flat out uint vF; flat out uint vId; out vec3 vP; flat out float vA;
// Whether what hides a line does so from here: from anywhere if the line is inside it; else from above, at this steepness or more.
bool hides(uint k){ if(k==0u) return true; if(uBoxed&&(k>3u||max(aA.z,aB.z)-uO.z+.05>uB1.z)) return false; return min(normalize(uEye.xyz-aA*uEye.w).z,normalize(uEye.xyz-aB*uEye.w).z)*254.>=float(k-1u); }
void main(){
  uvec4 st=stateOf(aSlot); uint fl=aSlot>>24; vF=st.r|((fl&2u)<<7); vId=(aSlot&0xFFFFFFu)+1u; vA=1.; // bit 256: a plan symbol, shown however deep
  gl_Position=vec4(2.,2.,2.,1.); vP=aA;
  if((st.r&1u)!=0u||(!uOwn&&(fl&7u&uSkip)!=0u)) return;
  if(aOver!=0u&&!uBare&&(stateOf(aOver-1u).r&33u)==0u&&hides(aOver>>24)) return; // unless that is hidden itself or seen through
  vec4 a=uVP*vec4(aA,1.),b=uVP*vec4(aB,1.);
  if(uPersp){ const float e=.03; if(a.w<e&&b.w<e) return; if(a.w<e) a=mix(a,b,(e-a.w)/(b.w-a.w)); else if(b.w<e) b=mix(b,a,(e-b.w)/(a.w-b.w)); }
  float t=float(gl_VertexID&1), s=float(gl_VertexID>>1)*2.-1.;
  vec2 pa=a.xy/a.w*uRes*.5, pb=b.xy/b.w*uRes*.5, d=pb-pa; float L=length(d);
  if(L<.04) return;
  d/=L;
  float w=uOwn?float(fl)*.1*uW:uW; if((st.r&6u)!=0u) w=max(w,uW)*((st.r&2u)!=0u?1.7:1.35);
  if(w<1.){ vA=w; w=1.; }
  vec4 p=t<.5?a:b; vP=(t<.5?aA:aB)-uO;
  p.xy+=(vec2(-d.y,d.x)*s+d*(t*2.-1.))*w*.5/(uRes*.5)*p.w;
  if((st.r&128u)!=0u) p.z=whole(p.z,st);
  // Lift lines off their own faces: nearer the eye by about what they are wide, and no more, or what lies just under a roof shows on it.
  if(uOwn) p.z=-.9999*p.w; else if(uPersp){ float n=p.w-max(.002,p.w*uPix*(.35+.35*w))*uBias; p.z=(uZ.x+uZ.y/n)*p.w; } else p.z-=.006*uBias/uDepth;
  gl_Position=p;
}`;
const LINE_FS = `#version 300 es
precision highp float; precision highp int;
flat in uint vF; flat in uint vId; in vec3 vP; flat in float vA;
uniform vec3 uInk,uAccent,uPaper,uF,uB0,uB1; uniform float uFar,uAlpha,uFade; uniform bool uCut,uBoxed,uFarAll; out vec4 o;
void main(){
  if(uBoxed&&(any(lessThan(vP,uB0-.002))||any(greaterThan(vP,uB1+.002)))) discard;
  float d=dot(vP,uF); if(uCut&&(vF&256u)==0u&&d>uFar+.002) discard;
  vec3 c=uInk; float a=uAlpha*vA;
  if((vF&8u)!=0u) a*=.35;
  if(uFade>0.) a*=1.-.7*clamp(d/uFade,0.,1.);
  if((vF&2u)!=0u){ c=uAccent; a=1.; } else if((vF&4u)!=0u){ c=uAccent; a=.95; }
  o=vec4(c*a,a);
}`;
const LINE_ID = `#version 300 es
precision highp float; precision highp int;
flat in uint vF; flat in uint vId; in vec3 vP; flat in float vA; uniform vec3 uF,uB0,uB1; uniform float uFar; uniform bool uCut,uBoxed; out vec4 o;
void main(){ if(uBoxed&&(any(lessThan(vP,uB0-.002))||any(greaterThan(vP,uB1+.002)))) discard; if(uCut&&(vF&256u)==0u&&dot(vP,uF)>uFar+.002) discard; o=vec4(float(vId&255u),float((vId>>8)&255u),float((vId>>16)&255u),255.)/255.; }`;
const DEPTH_FS = `#version 300 es
precision highp float; precision highp int; in vec3 vP; flat in vec4 vC; flat in uint vF; flat in uint vH; flat in uint vId;
uniform bool uBoxed; uniform vec3 uB0,uB1;
void main(){ if(uBoxed&&(any(lessThan(vP,uB0))||any(greaterThan(vP,uB1)))) discard; }`;
const SKY_VS = `#version 300 es
out vec2 v; void main(){ v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(v*2.-1.,1.,1.); }`;
const SKY_FS = `#version 300 es
precision highp float; in vec2 v; uniform vec3 uTop,uLow; out vec4 o; void main(){ o=vec4(mix(uLow,uTop,smoothstep(0.,1.,v.y)),1.); }`;
const GROUND_VS = `#version 300 es
precision highp float; uniform mat4 uVP; uniform vec4 uG; uniform float uZ; uniform vec3 uO; out vec3 vP;
void main(){ vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1); vP=vec3(mix(uG.xy,uG.zw,c),uZ)-uO; gl_Position=uVP*vec4(vP+uO,1.); }`;
const GROUND_FS = `#version 300 es
precision highp float; precision highp sampler2DShadow; in vec3 vP; uniform sampler2DShadow uMap; uniform mat4 uSunVP; uniform vec3 uInk; uniform float uShade; uniform bool uShadows; uniform vec4 uC; out vec4 o;
void main(){
  float s=1.;
  if(uShadows){ vec3 q=(uSunVP*vec4(vP,1.)).xyz*.5+.5; if(all(greaterThan(q,vec3(0.)))&&all(lessThan(q,vec3(1.)))){ s=0.; float e=1./float(textureSize(uMap,0).x); q.z-=.0004; for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) s+=texture(uMap,vec3(q.xy+vec2(i,j)*e*1.3,q.z)); s/=9.; } }
  float f=1.-smoothstep(uC.z*.35,uC.z,length(vP.xy-uC.xy)); float a=(1.-s)*uShade*f; o=vec4(uInk*a,a);
}`;

const FACE_STRIDE = 24, LINE_STRIDE = 32, CHUNK = 60000;

class Chunk {
  constructor() { this.items = new Map(); this.verts = 0; this.dirty = true; this.box = null; }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.geos = new Map(); this.sunk = new Map(); this.home = new Map(); this.slots = new Map(); this.ids = []; this.free = [];
    this.chunks = []; this.hot = null; this.dpr = 1; this.rev = 0;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no-webgl2');
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.init(); this.onrestore?.(); });
    this.init();
  }
  init() {
    const { gl } = this, make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) + src.slice(0, 80)); return s; };
    const prog = (vs, fs) => {
      const p = gl.createProgram();
      gl.attachShader(p, make(gl.VERTEX_SHADER, vs)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const { name, type } = gl.getActiveUniform(p, i); u[name] = { at: gl.getUniformLocation(p, name), type }; }
      return { p, u };
    };
    this.pr = { face: prog(FACE_VS, FACE_FS), faceId: prog(FACE_VS, FACE_ID), line: prog(LINE_VS, LINE_FS), lineId: prog(LINE_VS, LINE_ID), depth: prog(FACE_VS, DEPTH_FS), sky: prog(SKY_VS, SKY_FS), ground: prog(GROUND_VS, GROUND_FS) };
    this.empty = gl.createVertexArray();
    for (const c of this.chunks) { c.vao = null; c.dirty = true; }
    // Somewhere small to draw element numbers for picking.
    this.pickSize = 0;
    this.sun = null; this.shadowKey = '';
    this.epoch = (this.epoch || 0) + 1;
  }

  // ---- Geometry ----

  slot(id) {
    let s = this.slots.get(id);
    if (s === undefined) { s = this.free.length ? this.free.pop() : this.ids.length; this.slots.set(id, s); this.ids[s] = id; }
    return s;
  }
  /** `lines` are drawn in place of the geometry's own: per part {edge, ef, over, from}, as sunk.js has them. */
  set(id, geo, lines = null) {
    const old = this.home.get(id);
    if (old) { old.items.delete(id); old.verts -= this.geos.get(id).parts.reduce((s, p) => s + p.pos.length / 3, 0); old.dirty = true; this.home.delete(id); }
    this.rev++;
    if (!geo) {
      this.geos.delete(id); this.sunk.delete(id);
      const s = this.slots.get(id);
      if (s !== undefined) { this.slots.delete(id); this.ids[s] = undefined; this.free.push(s); }
      return;
    }
    this.geos.set(id, geo);
    if (lines) this.sunk.set(id, lines); else this.sunk.delete(id);
    const n = geo.parts.reduce((s, p) => s + p.pos.length / 3, 0);
    // Things being edited gather in small chunks, so a drag re-sends little.
    let c = this.hot;
    if (!c || c.verts + n > (this.bulk ? CHUNK : 6000)) { c = new Chunk(); this.chunks.push(c); this.hot = c; }
    c.items.set(id, geo); c.verts += n; c.dirty = true;
    this.home.set(id, c); this.slot(id);
  }
  clear() { for (const c of this.chunks) this.drop(c); this.chunks = []; this.geos.clear(); this.sunk.clear(); this.home.clear(); this.slots.clear(); this.ids = []; this.free = []; this.hot = null; this.rev++; }
  drop(c) { const { gl } = this; if (c.vao) { gl.deleteVertexArray(c.vao); gl.deleteVertexArray(c.lao); for (const b of c.bufs) gl.deleteBuffer(b); c.vao = null; } }
  /** Pack everything afresh when editing has left many small chunks. */
  tidy() {
    if (this.chunks.length < 60 || this.chunks.length < 3 * this.chunks.reduce((s, c) => s + c.verts, 0) / CHUNK) return;
    const all = [...this.geos]; for (const c of this.chunks) this.drop(c);
    this.chunks = []; this.home.clear(); this.hot = null;
    for (const [id, geo] of all) {
      const n = geo.parts.reduce((s, p) => s + p.pos.length / 3, 0); let c = this.hot;
      if (!c || c.verts + n > CHUNK) { c = new Chunk(); this.chunks.push(c); this.hot = c; }
      c.items.set(id, geo); c.verts += n; this.home.set(id, c);
    }
    this.hot = null;
  }
  sync() {
    this.chunks = this.chunks.filter(c => { if (c.items.size) return true; this.drop(c); if (this.hot === c) this.hot = null; return false; });
    for (const c of this.chunks) if (c.dirty) this.upload(c);
  }
  upload(c) {
    const { gl } = this;
    let nv = 0, ni = 0, ng = 0, ne = 0;
    for (const [id, g] of c.items) { for (const p of g.parts) { nv += p.pos.length / 3; ni += p.idx.length; ng += p.glass.length; } for (const p of this.sunk.get(id) || g.parts) ne += p.edge.length / 6; }
    const vb = new ArrayBuffer(nv * FACE_STRIDE), f = new Float32Array(vb), u = new Uint32Array(vb), idx = new Uint32Array(ni + ng), eb = new ArrayBuffer(ne * LINE_STRIDE), ef = new Float32Array(eb), eu = new Uint32Array(eb);
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let v = 0, i = 0, g2 = ni, e = 0;
    for (const [id, g] of c.items) {
      const slot = this.slots.get(id);
      for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], g.box[k]); box[k + 3] = Math.max(box[k + 3], g.box[k + 3]); }
      for (const p of g.parts) {
        const n = p.pos.length / 3, colN = typeof p.col === 'number', flN = typeof p.fl === 'number', look = p.nrm && new Uint32Array(p.nrm.buffer, p.nrm.byteOffset, n);
        for (let k = 0; k < n; k++) { const o = (v + k) * 6, q = k * 3; f[o] = p.pos[q]; f[o + 1] = p.pos[q + 1]; f[o + 2] = p.pos[q + 2]; u[o + 3] = colN ? p.col : p.col[k]; u[o + 4] = slot | (flN ? p.fl : p.fl[k]) << 24; if (look) u[o + 5] = look[k]; }
        for (let k = 0; k < p.idx.length; k++) idx[i++] = p.idx[k] + v;
        for (let k = 0; k < p.glass.length; k++) idx[g2++] = p.glass[k] + v;
        v += n;
      }
      for (const { edge, ef: fl, over, from } of this.sunk.get(id) || g.parts) {
        const same = typeof fl === 'number';
        for (let k = 0, q = 0; q < edge.length; k++, e++) { const o = e * 8; for (let i = 0; i < 6; i++) ef[o + i] = edge[q++]; eu[o + 6] = slot | (same ? fl : fl[k]) << 24; eu[o + 7] = over && over[k] && this.slots.has(over[k]) ? (this.slots.get(over[k]) + 1 | from[k] << 24) >>> 0 : 0; }
      }
    }
    if (!c.vao) {
      c.vao = gl.createVertexArray(); c.lao = gl.createVertexArray(); c.bufs = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
      this.faceLayout(c.vao, c.bufs[0], c.bufs[1]); this.lineLayout(c.lao, c.bufs[2]);
    }
    gl.bindVertexArray(c.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.bufs[0]); gl.bufferData(gl.ARRAY_BUFFER, vb, gl.STATIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.bufs[2]); gl.bufferData(gl.ARRAY_BUFFER, eb, gl.STATIC_DRAW);
    Object.assign(c, { solid: ni, glass: ng, lines: ne, box, dirty: false });
  }
  faceLayout(vao, buf, idx) {
    const { gl } = this;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FACE_STRIDE, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, FACE_STRIDE, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_INT, FACE_STRIDE, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.BYTE, true, FACE_STRIDE, 20);
    gl.bindVertexArray(null);
  }
  lineLayout(vao, buf, at = 0) {
    const { gl } = this;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [k, off] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, LINE_STRIDE, at + off); gl.vertexAttribDivisor(k, 1); }
    for (const [k, off] of [[2, 24], [3, 28]]) { gl.enableVertexAttribArray(k); gl.vertexAttribIPointer(k, 1, gl.UNSIGNED_INT, LINE_STRIDE, at + off); gl.vertexAttribDivisor(k, 1); }
    gl.bindVertexArray(null);
  }

  // ---- Per-view state ----

  /** `of(id)` gives {f: bits, c: [r, g, b]}: 1 hidden, 2 selected, 4 hover, 8 halftone, 16 own colour, 32 see-through, 64 picked by its edges only, 128 drawn whole though the cut passes through it (then c is from `whole()`). */
  setState(s, of) {
    const { gl } = this, rows = Math.max(1, Math.ceil(this.ids.length / 1024));
    if (!s.data || s.rows !== rows) { s.data = new Uint8Array(rows * 4096); s.rows = rows; s.tex && gl.deleteTexture(s.tex); s.tex = null; }
    for (let i = 0; i < this.ids.length; i++) { const id = this.ids[i], v = id === undefined ? 1 : of(id); if (typeof v === 'number') s.data[i * 4] = v; else { s.data[i * 4] = v.f; s.data[i * 4 + 1] = v.c[0]; s.data[i * 4 + 2] = v.c[1]; s.data[i * 4 + 3] = v.c[2]; } }
    if (!s.tex || s.epoch !== this.epoch) {
      s.tex = gl.createTexture(); s.epoch = this.epoch;
      gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8UI, 1024, rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, s.data);
  }
  /** What the cut shows, in painting order: [{id, z, w, thick, thin, caps}], higher z over lower. */
  setCuts(s, list) {
    const { gl } = this, by = new Map();
    let nl = 0, nv = 0, ni = 0;
    for (const c of list) {
      if (!this.slots.has(c.id)) continue;
      let g = by.get(c.z); if (!g) by.set(c.z, g = []);
      g.push(c); nl += (c.thick.length + c.thin.length) / 6;
      for (const p of c.caps || []) { nv += p.pos.length / 3; ni += p.tri.length; }
    }
    const lb = new ArrayBuffer(nl * LINE_STRIDE), lf = new Float32Array(lb), lu = new Uint32Array(lb), vb = new ArrayBuffer(nv * FACE_STRIDE), f = new Float32Array(vb), u = new Uint32Array(vb), idx = new Uint32Array(ni);
    let o = 0, v = 0, i = 0;
    s.cutSteps = [];
    for (const [, group] of [...by].sort((a, b) => a[0] - b[0])) {
      const step = { i0: i, l0: o / 8 };
      for (const c of group) {
        const slot = this.slots.get(c.id);
        for (const p of c.caps || []) {
          const n = p.pos.length / 3;
          for (let k = 0; k < n; k++) { const q = (v + k) * 6; f[q] = p.pos[k * 3]; f[q + 1] = p.pos[k * 3 + 1]; f[q + 2] = p.pos[k * 3 + 2]; u[q + 3] = p.c; u[q + 4] = (slot | p.h << 27) >>> 0; }
          for (const t of p.tri) idx[i++] = t + v;
          v += n;
        }
        for (const [run, w] of [[c.thin, 0.8], [c.thick, c.w]]) { const tag = (slot | Math.min(255, Math.round(w * 10)) << 24) >>> 0; for (let k = 0; k < run.length; k += 6) { for (let q = 0; q < 6; q++) lf[o + q] = run[k + q]; lu[o + 6] = tag; o += 8; } }
      }
      step.i = i - step.i0; step.l = o / 8 - step.l0;
      s.cutSteps.push(step);
    }
    if (!s.cutVao || s.cutEpoch !== this.epoch) {
      s.cutBufs = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()]; s.cutEpoch = this.epoch;
      s.cutVao = gl.createVertexArray(); this.faceLayout(s.cutVao, s.cutBufs[1], s.cutBufs[2]); s.lineVaos = [];
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.cutBufs[0]); gl.bufferData(gl.ARRAY_BUFFER, lb, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.cutBufs[1]); gl.bufferData(gl.ARRAY_BUFFER, vb, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(s.cutVao); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW); gl.bindVertexArray(null);
    // Instances can't start part-way through a buffer, so each step gets its own view of it.
    s.cutSteps.forEach((t, k) => { const vao = s.lineVaos[k] || (s.lineVaos[k] = gl.createVertexArray()); this.lineLayout(vao, s.cutBufs[0], t.l0 * LINE_STRIDE); t.vao = vao; });
  }
  drawCuts(state, face, line) {
    const { gl } = this;
    for (const t of state.cutSteps || []) {
      if (t.i) { this.use(face[0], face[1]); gl.bindVertexArray(state.cutVao); gl.drawElements(gl.TRIANGLES, t.i, gl.UNSIGNED_INT, t.i0 * 4); }
      if (t.l) { this.use(line[0], line[1]); gl.bindVertexArray(t.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, t.l); }
    }
  }
  freeState(s) { const { gl } = this; if (s.tex) gl.deleteTexture(s.tex); if (s.cutVao) { gl.deleteVertexArray(s.cutVao); for (const v of s.lineVaos) gl.deleteVertexArray(v); for (const b of s.cutBufs) gl.deleteBuffer(b); } s.tex = s.cutVao = null; s.cutSteps = []; }

  // ---- Drawing ----

  use(pr, values) {
    const { gl } = this;
    gl.useProgram(pr.p);
    for (const k in pr.u) {
      const v = values[k], { at, type } = pr.u[k];
      if (v === undefined) continue;
      switch (type) {
        case gl.FLOAT: gl.uniform1f(at, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(at, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(at, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(at, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(at, false, v); break; case gl.UNSIGNED_INT: gl.uniform1ui(at, v); break; default: gl.uniform1i(at, v);
      }
    }
  }
  seen(vp, box) {
    // Outside if all eight corners are beyond one side of the view.
    let m = 63;
    for (let i = 0; i < 8 && m; i++) {
      const x = box[(i & 1) * 3], y = box[(i >> 1 & 1) * 3 + 1], z = box[(i >> 2) * 3 + 2], w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15], X = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], Y = vp[1] * x + vp[5] * y + vp[9] * z + vp[13], Z = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
      m &= (X < -w ? 1 : 0) | (X > w ? 2 : 0) | (Y < -w ? 4 : 0) | (Y > w ? 8 : 0) | (Z < -w ? 16 : 0) | (Z > w ? 32 : 0);
    }
    return !m;
  }
  resize(w, h, dpr) { this.dpr = dpr; const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr)); if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; } }

  /** look: {mode, cut, far, skip, paper, ink, accent, sky, sun, shadows, box, hatch, poche, fade, edgeAlpha, lineW, ground} */
  uniforms(cam, look, state, res) {
    const O = cam.flat ? cam.O : cam.t;
    const box = look.box, sh = v => [v[0] - O[0], v[1] - O[1], v[2] - O[2]];
    return {
      uVP: cam.matrix(), uO: O, uState: 0, uMap: 1, uSkip: look.skip, uMode: look.mode, uCut: look.cut ? 1 : 0, uMirror: cam.mirror ? 1 : 0, uFar: look.far, uF: cam.F, uR: cam.R, uU: cam.U,
      uPaper: look.paper, uInk: look.ink, uAccent: look.accent, uSun: look.sun, uShadows: look.shadows && this.sun ? 1 : 0, uHatch: look.hatch || 0, uPoche: look.poche || 0, uPxM: cam.pxPerM(), uFade: look.fade || 0,
      uBoxed: box ? 1 : 0, uB0: box ? sh(box) : O, uB1: box ? sh(box.slice(3)) : O, uRes: res, uPersp: cam.flat || cam.ortho ? 0 : 1, uAlpha: look.edgeAlpha ?? 1, uBias: 1, uPix: cam.fov ? 2 * Math.tan(cam.fov / 2) / (cam.h * (this.dpr || 1)) : 0, uOwn: 0, uBare: look.mode === 3 ? 1 : 0, uEye: cam.flat ? [0, 0, -1, 0] : cam.ortho ? [...cam.F.map(v => -v), 0] : [...cam.eye, 1], uCap: 0, uCapV: 0, uPattern: look.pattern ? 1 : 0,
      uDepth: (cam.far - cam.near) / 2, uZ: [(cam.far + cam.near) / (cam.far - cam.near), -2 * cam.far * cam.near / (cam.far - cam.near)],
      uSunVP: this.sun ? this.sunMatrix(O) : undefined,
    };
  }
  sunMatrix(O) {
    // The map was made in world space; surfaces hand over positions relative to O.
    const m = this.sun.vp.slice();
    for (let r = 0; r < 4; r++) m[12 + r] += m[r] * O[0] + m[4 + r] * O[1] + m[8 + r] * O[2];
    return m;
  }

  draw({ x, y, w, h }, cam, look, state) {
    if (this.lost) return;
    const { gl, dpr } = this, H = this.canvas.height, vx = Math.round(x * dpr), vw = Math.round(w * dpr), vh = Math.round(h * dpr), vy = H - Math.round(y * dpr) - vh;
    if (look.shadows && look.sun) this.castShadows(look, state);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(vx, vy, vw, vh); gl.enable(gl.SCISSOR_TEST); gl.scissor(vx, vy, vw, vh);
    const [r, g, b] = look.paper;
    gl.clearColor(r, g, b, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, state.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.sun ? this.sun.tex : null);
    gl.activeTexture(gl.TEXTURE0);
    const u = this.uniforms(cam, look, state, [vw, vh]), vis = this.chunks.filter(c => this.seen(u.uVP, c.box));
    gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    if (look.sky) { gl.depthMask(false); this.use(this.pr.sky, { uTop: look.sky[0], uLow: look.sky[1] }); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); }
    if (look.crop) { const s = look.crop(cam); if (s) { const cx = Math.max(vx, vx + Math.round(s[0] * dpr)), cy = Math.max(vy, vy + vh - Math.round(s[3] * dpr)), cw = Math.min(vx + vw, vx + Math.round(s[2] * dpr)) - cx, ch = Math.min(vy + vh, vy + vh - Math.round(s[1] * dpr)) - cy; gl.scissor(cx, cy, Math.max(0, cw), Math.max(0, ch)); } }

    const faces = (from, n) => { for (const c of vis) { const k = n(c); if (k) { gl.bindVertexArray(c.vao); gl.drawElements(gl.TRIANGLES, k, gl.UNSIGNED_INT, from(c) * 4); } } };
    gl.enable(gl.POLYGON_OFFSET_FILL);
    if (look.mode !== 3) {
      this.use(this.pr.face, u);
      if (look.cut || look.box) {
        // Insides first: they are the solid fill of whatever is cut. They go back a little less than the
        // outsides do, to win where two solids touch, but not so much less that they show through a thin layer.
        gl.enable(gl.CULL_FACE); gl.cullFace(cam.mirror ? gl.BACK : gl.FRONT); gl.polygonOffset(0.85, -3); faces(() => 0, c => c.solid);
        gl.cullFace(cam.mirror ? gl.FRONT : gl.BACK); gl.polygonOffset(1, 1); faces(() => 0, c => c.solid); gl.disable(gl.CULL_FACE);
      } else { gl.polygonOffset(1, 1); faces(() => 0, c => c.solid); }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (look.ground) {
      gl.depthMask(false);
      this.use(this.pr.ground, { ...u, uG: look.ground.rect, uZ: look.ground.z, uC: [look.ground.c[0] - u.uO[0], look.ground.c[1] - u.uO[1], look.ground.r, 0], uShade: look.ground.shade, uInk: look.ground.ink });
      gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.depthMask(true);
    }
    const lines = (vao, n) => { gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); };
    const drawGlass = () => { if (look.mode === 3) return; gl.depthMask(false); this.use(this.pr.face, u); faces(c => c.solid, c => c.glass); gl.depthMask(true); };
    const opaqueGlass = look.mode === 2;
    if (opaqueGlass) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); this.use(this.pr.face, u); faces(c => c.solid, c => c.glass); gl.disable(gl.POLYGON_OFFSET_FILL); }
    if (look.edges !== false) { this.use(this.pr.line, { ...u, uW: (look.lineW || 1) * dpr }); for (const c of vis) if (c.lines) lines(c.lao, c.lines); }
    if (!opaqueGlass) drawGlass();
    if (look.cut && state.cutSteps?.length) { gl.disable(gl.DEPTH_TEST); this.drawCuts(state, [this.pr.face, { ...u, uCap: 1, uCapV: 1 }], [this.pr.line, { ...u, uW: (look.cutW || 1) * dpr, uOwn: 1, uAlpha: 1, uFade: 0 }]); gl.enable(gl.DEPTH_TEST); }
    gl.bindVertexArray(null); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND);
  }

  castShadows(look, state) {
    const { gl } = this, key = [this.rev, state.rev, look.sun.map(v => v.toFixed(3)), look.box].join();
    if (this.sun && this.shadowKey === key) return;
    this.shadowKey = key;
    const N = look.shadowSize || 2048;
    if (!this.sun) {
      const tex = gl.createTexture(), fb = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, N, N);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      this.sun = { tex, fb };
    }
    const b = look.bounds, S = look.sun, F = S.map(v => -v), R = Math.abs(S[2]) > 0.999 ? [1, 0, 0] : V(S), U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) { const p = [0, 1, 2].map(k => b[(i >> k & 1) * 3 + k]); [R, U, F].forEach((a, k) => { const v = a[0] * p[0] + a[1] * p[1] + a[2] * p[2]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }); }
    const m = new Float32Array(16);
    [R, U, F].forEach((a, k) => { const s = 2 / Math.max(1e-3, hi[k] - lo[k] + 1); for (let c = 0; c < 3; c++) m[c * 4 + k] = a[c] * s; m[12 + k] = -(hi[k] + lo[k]) / 2 * s; });
    m[15] = 1;
    this.sun.vp = m;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sun.fb); gl.viewport(0, 0, N, N); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, state.tex);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
    this.use(this.pr.depth, { uVP: m, uO: [0, 0, 0], uState: 0, uCapV: 0, uDepth: 1, uSkip: look.skip, uBoxed: look.box ? 1 : 0, uB0: look.box ? look.box.slice(0, 3) : [0, 0, 0], uB1: look.box ? look.box.slice(3) : [0, 0, 0] });
    for (const c of this.chunks) if (c.solid) { gl.bindVertexArray(c.vao); gl.drawElements(gl.TRIANGLES, c.solid, gl.UNSIGNED_INT, 0); }
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Elements within `r` pixels of a point, nearest first: [{id, d}]. */
  pick(cam, look, state, sx, sy, r = 6) {
    if (this.lost || !state.tex) return [];
    const { gl } = this, N = 2 * Math.round(r) + 1;
    if (this.pickSize < N) {
      if (this.pickFb) { gl.deleteFramebuffer(this.pickFb); gl.deleteTexture(this.pickTex); gl.deleteRenderbuffer(this.pickZ); }
      this.pickSize = Math.max(N, 33);
      this.pickFb = gl.createFramebuffer(); this.pickTex = gl.createTexture(); this.pickZ = gl.createRenderbuffer();
      gl.bindTexture(gl.TEXTURE_2D, this.pickTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.pickSize, this.pickSize);
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.pickZ); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.pickSize, this.pickSize);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pickTex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.pickZ);
    }
    this.sync();
    const u = this.uniforms(cam, look, state, [N, N]), m = u.uVP, kx = cam.w / N, ky = cam.h / N, cx = (sx / cam.w) * 2 - 1, cy = 1 - (sy / cam.h) * 2;
    for (let c = 0; c < 4; c++) { m[c * 4] = (m[c * 4] - cx * m[c * 4 + 3]) * kx; m[c * 4 + 1] = (m[c * 4 + 1] - cy * m[c * 4 + 3]) * ky; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFb); gl.viewport(0, 0, N, N); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, state.tex);
    const vis = this.chunks.filter(c => this.seen(m, c.box));
    if (look.mode !== 3) {
      gl.enable(gl.POLYGON_OFFSET_FILL); this.use(this.pr.faceId, u);
      const all = c => { gl.bindVertexArray(c.vao); if (c.solid + c.glass) gl.drawElements(gl.TRIANGLES, c.solid + c.glass, gl.UNSIGNED_INT, 0); };
      if (look.cut || look.box) { gl.enable(gl.CULL_FACE); gl.cullFace(cam.mirror ? gl.BACK : gl.FRONT); gl.polygonOffset(0.85, -3); vis.forEach(all); gl.cullFace(cam.mirror ? gl.FRONT : gl.BACK); gl.polygonOffset(1, 1); vis.forEach(all); gl.disable(gl.CULL_FACE); }
      else { gl.polygonOffset(1, 1); vis.forEach(all); }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    this.use(this.pr.lineId, { ...u, uW: 1.5, uBias: u.uBias * 2 });
    for (const c of vis) if (c.lines) { gl.bindVertexArray(c.lao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c.lines); }
    if (look.cut && state.cutSteps?.length) { gl.disable(gl.DEPTH_TEST); this.drawCuts(state, [this.pr.faceId, { ...u, uCap: 1, uCapV: 1 }], [this.pr.lineId, { ...u, uW: 1, uOwn: 1 }]); gl.enable(gl.DEPTH_TEST); }
    gl.bindVertexArray(null);
    const px = new Uint8Array(N * N * 4), hit = new Map(), c = (N - 1) / 2;
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const o = (j * N + i) * 4, s = px[o] | px[o + 1] << 8 | px[o + 2] << 16;
      if (!s) continue;
      const d = Math.hypot(i - c, j - c), id = this.ids[s - 1];
      if (id !== undefined && d <= r + 0.5 && !(hit.get(id) <= d)) hit.set(id, d);
    }
    return [...hit].map(([id, d]) => ({ id, d })).sort((a, b) => a.d - b.d);
  }
}
/** State for something a cut passes through but which is drawn whole; lo and hi are its nearest and farthest depths. */
export function whole(f, lo, hi) { const k = Math.max(0.02, Math.min(1, hi / (hi - lo))), g = Math.round(k * 255), off = Math.min(65535, Math.max(0, Math.round(-lo * g / 255 * 1000) + 3)); return { f: f | 128, c: [g, off >> 8, off & 255] }; }
const V = S => { const l = Math.hypot(S[0], S[1]); return [S[1] / l, -S[0] / l, 0]; };
