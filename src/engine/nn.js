// Perceptrón multicapa de valor: 769 -> 64 -> 32 -> 1 (tanh). Entrada dispersa (rasgos pieza-casilla + turno).
// Implementado en JS puro con retropropagación (SGD), sin dependencias.
import { N_IN } from './eval.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Net {
  constructor(h1 = 64, h2 = 32, seed = 7) {
    this.h1 = h1; this.h2 = h2;
    this.meta = { version: 1, games: 0, updates: 0, distilled: false };
    const n = N_IN * h1 + h1 + h1 * h2 + h2 + h2 + 1;
    this.P = new Float32Array(n);
    this.#bind();
    const r = rng(seed), g = () => (r() + r() + r() - 1.5) * 2; // ~N(0,1)
    for (let i = 0; i < this.W1.length; i++) this.W1[i] = g() * 0.05;
    for (let i = 0; i < this.W2.length; i++) this.W2[i] = g() * Math.sqrt(2 / h1);
    for (let i = 0; i < this.W3.length; i++) this.W3[i] = g() * Math.sqrt(2 / h2) * 0.5;
  }
  #bind() {
    const { h1, h2, P } = this; let o = 0;
    const take = (n) => { const v = P.subarray(o, o + n); o += n; return v; };
    this.W1 = take(N_IN * h1); this.b1 = take(h1); this.W2 = take(h1 * h2); this.b2 = take(h2); this.W3 = take(h2); this.b3 = take(1);
    this.a1 = new Float32Array(h1); this.a2 = new Float32Array(h2);
    this.d1 = new Float32Array(h1); this.d2 = new Float32Array(h2);
  }
  /** Valor en [-1,1] desde el punto de vista de las blancas. */
  predict(idx) {
    const { h1, h2, W1, b1, W2, b2, W3, a1, a2 } = this;
    a1.set(b1);
    for (let n = 0; n < idx.length; n++) { const o = idx[n] * h1; for (let j = 0; j < h1; j++) a1[j] += W1[o + j]; }
    a2.set(b2);
    for (let j = 0; j < h1; j++) {
      const v = a1[j];
      if (v <= 0) { a1[j] = 0; continue; }
      const o = j * h2; for (let k = 0; k < h2; k++) a2[k] += v * W2[o + k];
    }
    let out = this.b3[0];
    for (let k = 0; k < h2; k++) { if (a2[k] < 0) a2[k] = 0; out += a2[k] * W3[k]; }
    return Math.tanh(out);
  }
  /** Un paso de SGD hacia `target`. Devuelve el error cuadrático antes de actualizar. */
  train(idx, target, lr) {
    const { h1, h2, W1, b1, W2, b2, W3, a1, a2, d1, d2 } = this;
    const v = this.predict(idx);
    const err = v - target;
    const dOut = err * (1 - v * v);
    for (let k = 0; k < h2; k++) d2[k] = a2[k] > 0 ? dOut * W3[k] : 0;
    for (let j = 0; j < h1; j++) {
      if (a1[j] <= 0) { d1[j] = 0; continue; }
      const o = j * h2; let s = 0;
      for (let k = 0; k < h2; k++) s += W2[o + k] * d2[k];
      d1[j] = s;
    }
    for (let k = 0; k < h2; k++) W3[k] -= lr * dOut * a2[k];
    this.b3[0] -= lr * dOut;
    for (let j = 0; j < h1; j++) { const aj = a1[j]; if (aj > 0) { const o = j * h2; for (let k = 0; k < h2; k++) W2[o + k] -= lr * aj * d2[k]; } }
    for (let k = 0; k < h2; k++) b2[k] -= lr * d2[k];
    for (let n = 0; n < idx.length; n++) { const o = idx[n] * h1; for (let j = 0; j < h1; j++) W1[o + j] -= lr * d1[j]; }
    for (let j = 0; j < h1; j++) b1[j] -= lr * d1[j];
    return err * err;
  }
  activations() { return { l1: Array.from(this.a1, (x) => +x.toFixed(3)), l2: Array.from(this.a2, (x) => +x.toFixed(3)) }; }
  toJSON() {
    return { format: 1, h1: this.h1, h2: this.h2, meta: this.meta, w: Buffer.from(this.P.buffer, this.P.byteOffset, this.P.byteLength).toString('base64') };
  }
  static fromJSON(j) {
    const net = new Net(j.h1, j.h2);
    const buf = Buffer.from(j.w, 'base64');
    if (buf.byteLength !== net.P.byteLength) throw new Error('Pesos incompatibles con la arquitectura');
    net.P.set(new Float32Array(buf.buffer, buf.byteOffset, net.P.length));
    net.meta = { ...net.meta, ...j.meta };
    return net;
  }
}
