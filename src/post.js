// 描画の共通基盤(大気・グレーディング・爆発の光)と後処理
//  RC.tw は vec4[18] の共有ユニフォーム。three の標準シェーダーすべてへ「参照で」配るので、
//  メカ・建物・地形のどのマテリアルも、自動で同じ空気遠近・同じ爆発光・同じ色調整を受ける。
import * as THREE from 'three';
import { G, clamp } from './core.js';
const N = 18, tw = new Float32Array(N * 4);
export const RC = { tw, u: { value: tw }, i: { sun: 0, scat: 1, haze: 2, sunCol: 3, amb: 4, lift: 5, gain: 6, wind: 7, light: 8 }, nl: 0,
  set(i, x, y, z, w) { const o = i * 4; tw[o] = x; tw[o + 1] = y; tw[o + 2] = z; if (w !== undefined) tw[o + 3] = w; } };
export const TW_DECL = `
#ifndef TW_DECL
#define TW_DECL
uniform vec4 tw[${N}];
#endif
`;
// tw[0] 太陽方向,時刻 / [1] 太陽側の散乱色,有効 / [2] 霧密度,高さ減衰,基準高,夜 / [3] 直射色,光源数 / [4] 環境色,稲光 / [5] 影の色味,彩度 / [6] 光の色味,コントラスト / [7] 風xz,霧の一定成分,ビネット / [8+] 爆発光(位置,半径)(色)
export const TW_FOG = TW_DECL + `
vec3 twInscatter(vec3 dir, vec3 base){ float s = max(dot(dir, tw[0].xyz), 0.); float s2=s*s; float s8=s2*s2*s2*s2; return base + tw[1].rgb*(s8*.55 + s2*.2) * (1.-.5*max(dir.y,0.)); }
vec3 twFog(vec3 col, vec3 rel, vec3 base){
  float d = length(rel); vec3 dir = rel/max(d,.001); float k = tw[2].y;
  float a = exp(-clamp((cameraPosition.y - tw[2].z)*k,-1.5,30.)), y = clamp(rel.y*k,-20.,20.); float f = abs(y)>.01 ? (1.-exp(-y))/y : 1.-.5*y;
  float od = d*(tw[2].x*min(a*f,4.) + tw[7].z);
  vec3 e = 1.-exp(-od*vec3(.82,1.,1.24));
  return mix(col, twInscatter(dir, base), e);
}
`;
const C = THREE.ShaderChunk;
C.fog_pars_vertex = '#ifdef USE_FOG\nvarying float vFogDepth; varying vec3 vTw;\n#endif';
C.fog_vertex = '#ifdef USE_FOG\nvFogDepth=-mvPosition.z; vTw = mvPosition.xyz*mat3(viewMatrix);\n#endif';
C.fog_pars_fragment = `#ifdef USE_FOG
uniform vec3 fogColor; varying float vFogDepth; varying vec3 vTw;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear; uniform float fogFar;
#endif
${TW_FOG}
#endif`;
C.fog_fragment = `#ifdef USE_FOG
if (tw[1].w > .5) gl_FragColor.rgb = twFog(gl_FragColor.rgb, vTw, fogColor);
else {
#ifdef FOG_EXP2
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth));
#else
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth));
#endif
}
#endif`;
// 爆発・噴射の動的な光(最大4)。光がない間は分岐1つだけのコスト
C.lights_fragment_end += `
#ifdef USE_FOG
{ int twn = int(tw[3].w); for (int i=0;i<4;i++){ if (i>=twn) break; vec3 L = (viewMatrix*vec4(tw[8+i*2].xyz,1.)).xyz + vViewPosition; float r = tw[8+i*2].w, d2 = dot(L,L), q = clamp(1.-d2/(r*r),0.,1.); if (q>0.) { L*=inversesqrt(d2+.01); reflectedLight.directDiffuse += tw[9+i*2].rgb*q*q*(.25+.75*max(dot(normal,L),0.))*diffuseColor.rgb; } } }
#endif`;
export const TONE = `
vec3 twTone(vec3 c){
  c = max(c, 0.); float pk = max(c.r,max(c.g,c.b)); c = mix(c, vec3(pk), .22*smoothstep(1.2,9.,pk));
  c = (c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c = clamp(c,0.,1.);
  float l = dot(c, vec3(.2126,.7152,.0722)); vec3 sh = tw[5].rgb, hi = tw[6].rgb;
  c = mix(vec3(l), c, 1.+tw[5].w); c += sh*(1.-l)*(1.-l)*(.25+l); c *= 1.+hi*l;
  vec3 s = clamp(c,0.,1.); return mix(s, s*s*(3.-2.*s), tw[6].w);
}`;
C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(/vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/, () => TW_DECL + TONE + '\nvec3 CustomToneMapping( vec3 color ) { return twTone(color*toneMappingExposure); }');
for (const k in THREE.ShaderLib) { const s = THREE.ShaderLib[k]; if (s.uniforms) s.uniforms.tw = RC.u; }

// ---- 後処理 ----
const VS = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const pass = (fs, un, o = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 v;\n' + fs, uniforms: un, depthTest: false, depthWrite: false, fog: false, toneMapped: false, ...o });
export class Post {
  constructor(renderer) {
    this.r = renderer; renderer.toneMapping = THREE.CustomToneMapping; renderer.toneMappingExposure = 1; renderer.info.autoReset = false; this.w = this.h = 0; this.bloom = 1; this.sunUV = new THREE.Vector3(); this.rays = 0;
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri); this.quad.frustumCulled = false; this.sc = new THREE.Scene(); this.sc.add(this.quad); this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const t = () => ({ value: null }), px = () => ({ value: new THREE.Vector2() });
    this.mBright = pass(`uniform sampler2D t;uniform vec2 px;void main(){vec3 c=vec3(0.);float w=0.;for(int i=0;i<4;i++){vec3 s=texture2D(t,v+px*(vec2(i&1,i>>1)*2.-1.)).rgb;s=mix(vec3(0.),min(s,vec3(24.)),vec3(greaterThanEqual(s,vec3(0.))));float k=1./(1.+max(s.r,max(s.g,s.b)));c+=s*k;w+=k;}c/=w;float m=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(.85,2.2,m),1.);}`, { t: t(), px: px() });
    this.mDown = pass(`uniform sampler2D t;uniform vec2 px;void main(){vec3 c=texture2D(t,v).rgb*4.;c+=texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+vec2(px.x,-px.y)).rgb+texture2D(t,v+vec2(-px.x,px.y)).rgb;gl_FragColor=vec4(c/8.,1.);}`, { t: t(), px: px() });
    this.mUp = pass(`uniform sampler2D t;uniform vec2 px;uniform float k;void main(){vec3 c=(texture2D(t,v+vec2(px.x,0.)).rgb+texture2D(t,v-vec2(px.x,0.)).rgb+texture2D(t,v+vec2(0.,px.y)).rgb+texture2D(t,v-vec2(0.,px.y)).rgb)*2.+texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+vec2(px.x,-px.y)).rgb+texture2D(t,v+vec2(-px.x,px.y)).rgb;gl_FragColor=vec4(c/12.*k,1.);}`, { t: t(), px: px(), k: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mRay = pass(`uniform sampler2D t;uniform vec3 s;void main(){vec2 d=(s.xy-v)*.055;vec2 p=v;vec3 c=vec3(0.);float k=1.;for(int i=0;i<14;i++){p+=d;c+=texture2D(t,p).rgb*k;k*=.9;}gl_FragColor=vec4(min(c*.075,vec3(3.))*s.z,1.);}`, { t: t(), s: { value: this.sunUV } });
    this.mOut = pass(TW_DECL + TONE + `
uniform sampler2D t,b,g;uniform float bk,ex,ray,gr;uniform vec2 px;
void main(){vec2 q=v-.5;float r2=dot(q,q);
#ifdef HQ
vec2 ca=q*r2*.0055;vec3 c=vec3(texture2D(t,v+ca).r,texture2D(t,v).g,texture2D(t,v-ca).b);
#else
vec3 c=texture2D(t,v).rgb;
#endif
c+=texture2D(b,v).rgb*bk;
#ifdef HQ
if(ray>0.)c+=texture2D(g,v).rgb*ray;
#endif
c*=ex*(1.-r2*tw[7].w);c=twTone(c);
c=mix(c*12.92,1.055*pow(max(c,vec3(.0031308)),vec3(1./2.4))-.055,step(vec3(.0031308),c));
float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));c+=(n-.5)*gr;
#ifdef HQ
gl_FragColor=vec4(c,1.);
#else
gl_FragColor=vec4(c,dot(c,vec3(.299,.587,.114)));
#endif
}`, { t: t(), b: t(), g: t(), bk: { value: .1 }, ex: { value: 1 }, ray: { value: 0 }, gr: { value: 1.5 / 255 }, px: px(), tw: RC.u });
    // 軽量FXAA(輝度はアルファに入っている)
    this.mAA = pass(`uniform sampler2D t;uniform vec2 px;void main(){vec4 m=texture2D(t,v);float a=texture2D(t,v+vec2(-px.x,-px.y)).a,b=texture2D(t,v+vec2(px.x,-px.y)).a,c=texture2D(t,v+vec2(-px.x,px.y)).a,d=texture2D(t,v+px).a;float lo=min(m.a,min(min(a,b),min(c,d))),hi=max(m.a,max(max(a,b),max(c,d)));if(hi-lo<max(.03,hi*.1)){gl_FragColor=vec4(m.rgb,1.);return;}
vec2 e=vec2(-((a+b)-(c+d)),(a+c)-(b+d));float k=1./(min(abs(e.x),abs(e.y))+max((a+b+c+d)*.03,.008));e=clamp(e*k,-8.,8.)*px;vec3 A=.5*(texture2D(t,v+e*(1./3.-.5)).rgb+texture2D(t,v+e*(2./3.-.5)).rgb);vec4 B0=texture2D(t,v-e*.5),B1=texture2D(t,v+e*.5);vec3 B=A*.5+.25*(B0.rgb+B1.rgb);float l=dot(B,vec3(.299,.587,.114));gl_FragColor=vec4(l<lo||l>hi?A:B,1.);}`, { t: t(), px: px() });
  }
  setSize(w, h, pr = 1) {
    this.r.setPixelRatio(pr); this.r.setSize(w, h, false); const W = Math.max(2, Math.floor(w * pr)), H = Math.max(2, Math.floor(h * pr)), q = G.q ? G.q.name : 'LOW', k = W + 'x' + H + q; if (k === this.key) return; this.key = k; this.q = q; this._free(); if (q === 'LOW') return; const hq = q === 'HIGH', hf = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: hq ? 4 : 0 }); this.ldr = hq ? null : new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
    this.lv = []; let a = W >> (hq ? 1 : 2), b = H >> (hq ? 1 : 2); for (let i = 0; i < (hq ? 6 : 4) && a > 6 && b > 6; i++, a >>= 1, b >>= 1) this.lv.push(new THREE.WebGLRenderTarget(a, b, hf));
    if (hq) { this.gr = new THREE.WebGLRenderTarget(W >> 2, H >> 2, hf); this.mOut.defines = { HQ: 1 }; } else this.mOut.defines = {}; this.mOut.needsUpdate = true;
  }
  _free() { for (const x of [this.rt, this.ldr, this.gr, ...(this.lv || [])]) if (x) x.dispose(); this.rt = this.ldr = this.gr = null; this.lv = []; }
  _p(m, to, clear = true) { this.quad.material = m; this.r.setRenderTarget(to); const a = this.r.autoClear; this.r.autoClear = clear; this.r.render(this.sc, this.cam); this.r.autoClear = a; }
  render(scene, camera) {
    const r = this.r; r.info.reset(); if (!this.rt || (G.q && G.q.name !== this.q)) { if (G.q && G.q.name !== this.q && this.key) { const s = r.getSize(new THREE.Vector2()); this.setSize(s.x, s.y, r.getPixelRatio()); } if (!this.rt) { r.setRenderTarget(null); r.render(scene, camera); return; } }
    const hq = this.q === 'HIGH', L = this.lv, U = this.mOut.uniforms; r.setRenderTarget(this.rt); r.render(scene, camera);
    let m = this.mBright.uniforms; m.t.value = this.rt.texture; m.px.value.set(.5 / L[0].width, .5 / L[0].height); this._p(this.mBright, L[0]);
    for (let i = 1; i < L.length; i++) { m = this.mDown.uniforms; m.t.value = L[i - 1].texture; m.px.value.set(1 / L[i - 1].width, 1 / L[i - 1].height); this._p(this.mDown, L[i]); }
    // 太陽が画面内にあるときだけ光芒を計算
    let ray = 0; if (hq && tw[7 * 4 + 3] > 0 && this.rays > 0) { const s = this.sunUV; s.set(tw[0], tw[1], tw[2]).transformDirection(camera.matrixWorldInverse); if (s.z < -.05) { s.applyMatrix4(camera.projectionMatrix); s.set(s.x * .5 + .5, s.y * .5 + .5, 1); const o = Math.max(Math.abs(s.x - .5), Math.abs(s.y - .5)); ray = clamp(1.6 - o * 1.7, 0, 1) * this.rays; if (ray > 0) { this.mRay.uniforms.t.value = L[Math.min(1, L.length - 1)].texture; this._p(this.mRay, this.gr); U.g.value = this.gr.texture; } } }
    for (let i = L.length - 1; i > 0; i--) { m = this.mUp.uniforms; m.t.value = L[i].texture; m.px.value.set(1 / L[i].width, 1 / L[i].height); m.k.value = i === L.length - 1 ? .8 : 1; this._p(this.mUp, L[i - 1], false); }
    U.t.value = this.rt.texture; U.b.value = L[0].texture; U.bk.value = (hq ? .15 : .19) * this.bloom; U.ex.value = r.toneMappingExposure; U.ray.value = ray * .5;
    if (hq) this._p(this.mOut, null); else { this._p(this.mOut, this.ldr); this.mAA.uniforms.t.value = this.ldr.texture; this.mAA.uniforms.px.value.set(1 / this.ldr.width, 1 / this.ldr.height); this._p(this.mAA, null); }
  }
  dispose() { this._free(); for (const m of [this.mBright, this.mDown, this.mUp, this.mRay, this.mOut, this.mAA]) m.dispose(); this.quad.geometry.dispose(); }
}
// 足元1km四方の高さ/地表色テクスチャ(world.js が更新)。草・衝撃波・焦げ跡・影が地形に沿う
RC.hmH = { value: null }; RC.hmC = { value: null };
export const TW_HM = `
uniform highp sampler2D hmH; uniform sampler2D hmC;
float twH(vec2 p){ vec2 u=p/16.; vec2 i=floor(u),f=u-i; ivec2 a=ivec2(mod(i,64.)),b=ivec2(mod(i+1.,64.)); float q=texelFetch(hmH,ivec2(b.x,a.y),0).r,r=texelFetch(hmH,ivec2(a.x,b.y),0).r; if(f.x+f.y<=1.){float o=texelFetch(hmH,a,0).r; return o+(q-o)*f.x+(r-o)*f.y;} float d=texelFetch(hmH,b,0).r; return d+(r-d)*(1.-f.x)+(q-d)*(1.-f.y); }
`;
