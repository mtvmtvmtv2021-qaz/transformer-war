// 爆発の炎と煙: C++(cpp/vfx.cpp)の流体計算を裏のWorkerで走らせ、連番の立体煙テクスチャを作る。
// できるまで、またはWebAssemblyが使えない環境では、fx.jsの従来の爆発がそのまま使われる。
import * as THREE from 'three';
import wasm from './vfxwasm.js';
export const FR = 32;
const cache = new Map();
const W = `onmessage=async e=>{const {b,jobs,T,N,F}=e.data;try{const x=(await WebAssembly.instantiate(b,{})).instance.exports;x._initialize&&x._initialize();for(let k=0;k<jobs.length;k++){x.init(jobs[k],(Math.random()*1e6|0)+1,N);const A=new Uint8Array(T*T*4*F),B=new Uint8Array(T*T*F);for(let f=0;f<F;f++){x.step(.035);x.render(T,1);A.set(new Uint8Array(x.memory.buffer,x.memA(),T*T*4),f*T*T*4);B.set(new Uint8Array(x.memory.buffer,x.memB(),T*T),f*T*T);}postMessage({k,A,B},[A.buffer,B.buffer]);}postMessage({done:1});}catch(r){postMessage({err:String(r)});}}`;
// 画質ごとに1度だけ計算。戻り値の ready が立ったら使える
export function volume(q) {
  let v = cache.get(q); if (v) return v; const low = q === 'LOW', T = low ? 72 : q === 'HIGH' ? 128 : 96, N = low ? 40 : q === 'HIGH' ? 52 : 46, jobs = low ? [0, 1] : [0, 1, 0, 1], L = jobs.length * FR;
  v = { ready: false, n: 1, A: null, B: null, ms: 0, err: '' }; cache.set(q, v); if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') { v.err = 'unsupported'; return v; }
  try {
    const a = new Uint8Array(T * T * 4 * L), b = new Uint8Array(T * T * L), bin = Uint8Array.from(atob(wasm), c => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([W], { type: 'text/javascript' })), w = new Worker(url), t0 = performance.now(), end = e => { v.err = e; w.terminate(); URL.revokeObjectURL(url); };
    w.onerror = e => end(e.message || 'worker'); w.onmessage = ({ data: d }) => {
      if (d.err) return end(d.err); if (d.done) return end(''); { a.set(d.A, d.k * FR * T * T * 4); b.set(d.B, d.k * FR * T * T); } if (!(d.k & 1)) return; // 空中・地面の組がそろうたびに使えるようにする
      if (v.ready) { v.A.needsUpdate = v.B.needsUpdate = true; v.n++; return; }
      const mk = (x, f) => { const t = new THREE.DataArrayTexture(x, T, T, L); t.format = f; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
      v.A = mk(a, THREE.RGBAFormat); v.B = mk(b, THREE.RedFormat); v.ms = performance.now() - t0; v.ready = true;
    }; w.postMessage({ b: bin, jobs, T, N, F: FR });
  } catch (e) { v.err = String(e); }
  return v;
}
