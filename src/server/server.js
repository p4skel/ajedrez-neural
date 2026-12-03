import express from 'express';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Chess } from 'chess.js';
import { Pool } from './pool.js';
import { Net } from '../engine/nn.js';
import { loadNet, saveNet, resetNet, loadState, saveState } from './state.js';
import { MODELS, LEVELS } from '../engine/agent.js';
import { replay, tdUpdate } from '../engine/trainer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = +process.env.PORT || 8080;
const WORKERS = +process.env.WORKERS || Math.max(1, Math.min(4, os.availableParallelism() - 1));
const MAX_THINK_MS = +process.env.MAX_THINK_MS || 8000;
const LEARNING = process.env.LEARNING_ENABLED !== 'false';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const TRAIN_ENABLED = process.env.TRAIN_ENABLED ? process.env.TRAIN_ENABLED === 'true' : process.env.NODE_ENV !== 'production';

let net = loadNet();
let state = loadState();
const pool = new Pool(WORKERS, net.toJSON());
const metrics = { moves: 0, moveErrors: 0, learned: 0, started: Date.now(), byModel: {} };

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  });
  next();
});
app.use(express.json({ limit: '32kb' }));

// Limitador sencillo en memoria (por IP, ventana de 1 min)
const hits = new Map();
const limit = (max) => (req, res, next) => {
  const k = req.ip + req.path, now = Date.now(), h = hits.get(k) || { t: now, n: 0 };
  if (now - h.t > 60000) { h.t = now; h.n = 0; }
  if (++h.n > max) return res.status(429).json({ error: 'Demasiadas solicitudes' });
  hits.set(k, h); next();
};
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.t > 60000) hits.delete(k); }, 60000).unref();

const adminOnly = (req, res, next) => {
  if (ADMIN_TOKEN) return req.get('x-admin-token') === ADMIN_TOKEN ? next() : res.status(401).json({ error: 'No autorizado' });
  return TRAIN_ENABLED ? next() : res.status(403).json({ error: 'Entrenamiento deshabilitado (define ADMIN_TOKEN y TRAIN_ENABLED=true)' });
};

// ---- sondas y métricas
app.get(['/healthz', '/api/health'], (req, res) => res.json({ status: 'ok' }));
app.get('/readyz', (req, res) => (pool.stats().workers > 0 ? res.json({ status: 'ready' }) : res.status(503).json({ status: 'not-ready' })));
app.get('/metrics', (req, res) => {
  const p = pool.stats();
  const lines = [
    '# TYPE chess_moves_total counter', `chess_moves_total ${metrics.moves}`,
    '# TYPE chess_move_errors_total counter', `chess_move_errors_total ${metrics.moveErrors}`,
    '# TYPE chess_games_learned_total counter', `chess_games_learned_total ${metrics.learned}`,
    '# TYPE chess_workers_busy gauge', `chess_workers_busy ${p.busy}`,
    '# TYPE chess_queue_length gauge', `chess_queue_length ${p.queued}`,
    '# TYPE chess_nn_updates gauge', `chess_nn_updates ${net.meta.updates}`,
    '# TYPE chess_uptime_seconds gauge', `chess_uptime_seconds ${Math.round((Date.now() - metrics.started) / 1000)}`,
    ...Object.entries(metrics.byModel).map(([m, n]) => `chess_moves_by_model_total{model="${m}"} ${n}`),
  ];
  res.type('text/plain').send(lines.join('\n') + '\n');
});

// ---- API
app.get('/api/info', (req, res) => res.json({ alumno: process.env.ALUMNO || '', version: process.env.VERSION || 'local', host: os.hostname() }));
app.get('/api/status', (req, res) => res.json({
  models: MODELS, levels: Object.keys(LEVELS).map(Number),
  nn: { ...net.meta, arch: `769-${net.h1}-${net.h2}-1` },
  stats: { games: state.games, humanWins: state.humanWins, agentWins: state.agentWins, draws: state.draws },
  bandit: state.bandit, pool: pool.stats(), learning: LEARNING, training: trainState, trainEnabled: TRAIN_ENABLED,
}));

app.post('/api/move', limit(120), async (req, res) => {
  const { fen, history = [], model = 'adaptive', level = 3 } = req.body || {};
  try {
    if (typeof fen !== 'string' || fen.length > 120) return res.status(400).json({ error: 'FEN inválido' });
    if (!Array.isArray(history) || history.length > 600 || !history.every((s) => typeof s === 'string' && s.length < 12)) return res.status(400).json({ error: 'Historial inválido' });
    try { new Chess(fen); } catch { return res.status(400).json({ error: 'FEN inválido' }); }
    const out = await pool.run({ fen, history, model: String(model), level: +level, maxMs: MAX_THINK_MS, bandit: state.bandit });
    metrics.moves++;
    metrics.byModel[out.info.usedModel] = (metrics.byModel[out.info.usedModel] || 0) + 1;
    res.json(out);
  } catch (e) {
    metrics.moveErrors++;
    res.status(e.status || (/legales/.test(e.message) ? 400 : 500)).json({ error: e.message });
  }
});

// Aprendizaje a partir de una partida real: TD(λ) sobre la red + recompensa para el bandido.
app.post('/api/learn', limit(30), (req, res) => {
  try {
    const { moves, agentColor, usage = [] } = req.body || {};
    if (!Array.isArray(moves) || moves.length < 4 || moves.length > 400 || !['w', 'b'].includes(agentColor)) return res.status(400).json({ error: 'Partida inválida' });
    const { traj, chess } = replay(moves);
    let z = null;
    if (chess.isCheckmate()) z = chess.turn() === 'w' ? -1 : 1;
    else if (chess.isDraw() || chess.isStalemate()) z = 0;
    else return res.status(400).json({ error: 'La partida no ha terminado' });
    // Los desenlaces por abandono/tiempo no se aceptan: solo posiciones terminales reales.
    state.games++;
    const agentScore = z === 0 ? 0.5 : (z > 0) === (agentColor === 'w') ? 1 : 0;
    if (agentScore === 1) state.agentWins++; else if (agentScore === 0) state.humanWins++; else state.draws++;
    for (const u of usage.slice(0, 400)) {
      if (!['classic', 'neural', 'mcts'].includes(u?.model) || typeof u.style !== 'string' || u.style.length > 20) continue;
      const row = (state.bandit[u.style] ||= {});
      const s = (row[u.model] ||= { n: 0, r: 0 });
      s.n++; s.r += agentScore;
    }
    let loss = null;
    if (LEARNING) {
      loss = tdUpdate(net, traj, z, { lr: 0.0015, epochs: 2 });
      net.meta.games++;
      pool.setNet(net.toJSON());
      saveNet(net);
    }
    saveState(state);
    metrics.learned++;
    res.json({ ok: true, result: z, loss, nn: net.meta, stats: { games: state.games, agentWins: state.agentWins, humanWins: state.humanWins, draws: state.draws } });
  } catch (e) { res.status(400).json({ error: 'Partida inválida' }); }
});

// ---- entrenamiento por autojuego (hilo aparte)
let trainState = { running: false, game: 0, games: 0, stats: null };
let trainer = null;
app.post('/api/train/start', adminOnly, limit(10), (req, res) => {
  if (trainState.running) return res.status(409).json({ error: 'Ya hay un entrenamiento en curso' });
  const games = Math.max(1, Math.min(500, +req.body?.games || 20));
  trainer = new Worker(new URL('./trainWorker.js', import.meta.url));
  trainState = { running: true, game: 0, games, stats: null };
  trainer.on('message', (m) => {
    if (m.type === 'progress') { trainState.game = m.game; trainState.stats = m.stats; }
    if (m.net) {
      net = Net.fromJSON(m.net); pool.setNet(m.net); saveNet(net);
    }
    if (m.type === 'done') { trainState.running = false; trainer.terminate(); trainer = null; }
  });
  trainer.on('error', (e) => { console.error('train error', e); trainState.running = false; });
  trainer.postMessage({ type: 'start', games, net: net.toJSON() });
  res.json({ ok: true, games });
});
app.post('/api/train/stop', adminOnly, (req, res) => { trainer?.postMessage({ type: 'stop' }); res.json({ ok: true }); });
app.post('/api/train/reset', adminOnly, (req, res) => {
  if (trainState.running) return res.status(409).json({ error: 'Detén el entrenamiento primero' });
  net = resetNet(); pool.setNet(net.toJSON()); res.json({ ok: true, nn: net.meta });
});

// ---- estáticos
app.use('/vendor', express.static(path.join(root, 'node_modules/chess.js/dist/esm'), { maxAge: '7d' }));
app.use(express.static(path.join(root, 'public'), { maxAge: '5m' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado' }));
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.status === 413 ? 'Cuerpo demasiado grande' : 'Solicitud inválida' }));

const server = app.listen(PORT, () => console.log(`Ajedrez neural en :${PORT} (workers=${WORKERS}, aprendizaje=${LEARNING}, red=${net.h1}/${net.h2} act=${net.meta.updates})`));
const shutdown = async () => {
  console.log('Apagando…');
  server.close(); trainer?.terminate(); saveState(state); await pool.close(); process.exit(0);
};
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
