// Pool de hilos de trabajo: la búsqueda es CPU-bound y no debe bloquear el bucle de eventos.
import { Worker } from 'node:worker_threads';

export class Pool {
  constructor(size, netJson, maxQueue = 50) {
    this.workers = []; this.queue = []; this.pending = new Map(); this.seq = 0; this.maxQueue = maxQueue;
    for (let i = 0; i < size; i++) this.#spawn(netJson);
    this.net = netJson;
  }
  #spawn(netJson) {
    const w = new Worker(new URL('./worker.js', import.meta.url));
    const slot = { w, busy: null };
    w.on('message', (m) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer); this.pending.delete(m.id); slot.busy = null;
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
      this.#drain();
    });
    w.on('error', (e) => { console.error('worker error', e); this.#recycle(slot); });
    w.on('exit', (code) => { if (code !== 0 && !this.closing) this.#recycle(slot); });
    w.postMessage({ type: 'weights', net: netJson });
    this.workers.push(slot);
  }
  #recycle(slot) {
    const i = this.workers.indexOf(slot);
    if (i < 0) return;
    this.workers.splice(i, 1);
    if (slot.busy) { const p = this.pending.get(slot.busy); if (p) { clearTimeout(p.timer); this.pending.delete(slot.busy); p.reject(new Error('worker reiniciado')); } }
    slot.w.terminate();
    this.#spawn(this.net);
    this.#drain();
  }
  setNet(netJson) { this.net = netJson; for (const s of this.workers) s.w.postMessage({ type: 'weights', net: netJson }); }
  run(req, timeoutMs = 15000) {
    if (this.queue.length >= this.maxQueue) return Promise.reject(Object.assign(new Error('Servidor ocupado'), { status: 503 }));
    return new Promise((resolve, reject) => { this.queue.push({ req, resolve, reject, timeoutMs }); this.#drain(); });
  }
  #drain() {
    for (const slot of this.workers) {
      if (slot.busy || !this.queue.length) continue;
      const job = this.queue.shift(), id = ++this.seq;
      slot.busy = id;
      const timer = setTimeout(() => { this.pending.delete(id); job.reject(new Error('Tiempo de búsqueda agotado')); this.#recycle(slot); }, job.timeoutMs);
      this.pending.set(id, { resolve: job.resolve, reject: job.reject, timer });
      slot.w.postMessage({ type: 'move', id, req: job.req });
    }
  }
  stats() { return { workers: this.workers.length, busy: this.workers.filter((s) => s.busy).length, queued: this.queue.length }; }
  async close() { this.closing = true; await Promise.all(this.workers.map((s) => s.w.terminate())); }
}
