// Agente: reúne los modelos de decisión (aleatorio, clásico, neuronal, MCTS, adaptativo).
import { Chess } from 'chess.js';
import { Net } from './nn.js';
import { features, scan, evalClassic } from './eval.js';
import { search, MATE } from './search.js';
import { mcts } from './mcts.js';
import { vToCp } from './trainer.js';

export const MODELS = {
  random: { name: 'Novato (aleatorio)', desc: 'Juega al azar con preferencia por capturas.' },
  classic: { name: 'Clásico α-β', desc: 'Alfa-beta + evaluación de material y casillas.' },
  neural: { name: 'Red neuronal α-β', desc: 'Búsqueda alfa-beta evaluada por la red de valor (híbrida).' },
  mcts: { name: 'MCTS + red de valor', desc: 'Árbol de Monte Carlo guiado por la red (estilo AlphaZero ligero).' },
  adaptive: { name: 'Adaptativo (bandido)', desc: 'Perfila tu estilo y elige modelo con aprendizaje por refuerzo (UCB).' },
};
export const LEVELS = {
  1: { depth: 1, time: 300, temp: 260, sims: 60, mctsT: 1.2 },
  2: { depth: 2, time: 700, temp: 90, sims: 160, mctsT: 0.6 },
  3: { depth: 3, time: 1500, temp: 25, sims: 400, mctsT: 0.2 },
  4: { depth: 4, time: 3000, temp: 0, sims: 900, mctsT: 0 },
  5: { depth: 6, time: 6000, temp: 0, sims: 2200, mctsT: 0 },
};

const BOOK = {
  '': ['e4', 'd4', 'Nf3', 'c4'],
  'e4': ['e5', 'c5', 'e6', 'c6'], 'd4': ['d5', 'Nf6'], 'Nf3': ['d5', 'Nf6'], 'c4': ['e5', 'Nf6'],
  'e4 e5': ['Nf3'], 'e4 c5': ['Nf3'], 'e4 e6': ['d4'], 'e4 c6': ['d4'],
  'd4 d5': ['c4', 'Nf3'], 'd4 Nf6': ['c4', 'Nf3'],
  'e4 e5 Nf3': ['Nc6'], 'e4 c5 Nf3': ['d6', 'Nc6'], 'e4 e5 Nf3 Nc6': ['Bb5', 'Bc4'],
  'd4 d5 c4': ['e6', 'c6'], 'd4 Nf6 c4': ['e6', 'g6'],
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const winProb = (cp) => 1 / (1 + Math.exp(-cp / 400));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const strip = (m) => ({ from: m.from, to: m.to, promotion: m.promotion, san: m.san });

export class Engine {
  constructor(netJson) { this.setNet(netJson); }
  setNet(json) { this.net = Net.fromJSON(json); this.version = json.meta?.updates ?? 0; }

  neuralEval = (chess) => {
    const s = scan(chess);
    return 0.8 * vToCp(this.net.predict(s.idx)) + 0.2 * s.cp;
  };

  /** Analiza al humano con búsqueda corta: pérdida media en centipeones y agresividad. */
  profile(history, playerColor) {
    const chess = new Chess();
    const losses = [];
    let aggr = 0, mine = 0;
    const startPly = Math.max(0, history.length - 22);
    for (let i = 0; i < history.length; i++) {
      const color = chess.turn();
      const san = history[i];
      if (color === playerColor) {
        mine++;
        if (san.includes('x') || san.includes('+')) aggr++;
        if (i >= startPly) {
          const r = search(chess, { evalFn: evalClassic, maxDepth: 1, timeMs: 250, rootScores: true });
          const sign = color === 'w' ? 1 : -1;
          const best = Math.max(...r.rootScores.map((x) => x.cp * sign));
          const got = r.rootScores.find((x) => x.san === san);
          if (got) losses.push(Math.max(0, best - got.cp * sign));
        }
      }
      chess.move(san);
    }
    const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
    const blunders = losses.filter((l) => l > 150).length;
    const aggression = mine ? aggr / mine : 0;
    let style = 'pasivo';
    if (mine < 3) style = 'desconocido';
    else if (avgLoss > 90 || blunders >= 2) style = 'impreciso';
    else if (avgLoss < 35 && aggression <= 0.35) style = 'preciso';
    else if (aggression > 0.35) style = 'agresivo';
    return { moves: mine, avgLoss: Math.round(avgLoss), blunders, aggression: +aggression.toFixed(2), accuracy: Math.round(100 * Math.exp(-avgLoss / 120)), style };
  }

  /** Bandido UCB1 por contexto (estilo del humano) con priors de reglas heurísticas. */
  banditPick(style, table = {}) {
    const arms = ['classic', 'neural', 'mcts'];
    const prior = { impreciso: 'classic', preciso: 'neural', agresivo: 'neural', pasivo: 'mcts', desconocido: 'neural' }[style];
    const row = table[style] || {};
    const stats = arms.map((a) => {
      const s = row[a] || { n: 0, r: 0 };
      const pn = a === prior ? 3 : 1, pr = a === prior ? 1.8 : 0.5; // prior optimista suave
      return { a, n: s.n + pn, r: s.r + pr, real: s.n };
    });
    const N = stats.reduce((x, s) => x + s.n, 0);
    for (const s of stats) s.ucb = s.r / s.n + 0.45 * Math.sqrt(Math.log(N) / s.n);
    stats.sort((x, y) => y.ucb - x.ucb);
    return { arm: stats[0].a, stats };
  }

  chooseMove(req) {
    const t0 = Date.now();
    const chess = new Chess(req.fen);
    const legal = chess.moves({ verbose: true });
    if (!legal.length) throw new Error('No hay jugadas legales');
    const level = clamp(parseInt(req.level) || 3, 1, 5);
    const L = LEVELS[level];
    const maxMs = req.maxMs || 8000;
    const history = req.history || [];
    let model = MODELS[req.model] ? req.model : 'adaptive';
    const info = { model, level, reason: '' };
    let prof = null;

    if (model === 'adaptive') {
      const humanColor = chess.turn() === 'w' ? 'b' : 'w';
      prof = this.profile(history, humanColor);
      const bp = this.banditPick(prof.style, req.bandit);
      model = bp.arm;
      info.profile = prof; info.style = prof.style; info.adaptive = true; info.bandit = bp.stats.map((s) => ({ arm: s.a, ucb: +s.ucb.toFixed(2), n: s.real }));
      info.reason = `Perfil del rival: ${prof.style} (precisión ${prof.accuracy}%, agresividad ${Math.round(prof.aggression * 100)}%). Bandido UCB elige «${MODELS[model].name}».`;
      info.usedModel = model;
    }

    // Libro de aperturas (solo niveles >=3)
    if (level >= 3 && model !== 'random' && history.length <= 8) {
      const key = history.join(' ');
      const c = (BOOK[key] || []).filter((s) => legal.some((m) => m.san === s));
      if (c.length) {
        const san = pick(c), m = legal.find((x) => x.san === san);
        return { ...strip(m), info: { ...info, usedModel: info.usedModel || model, book: true, reason: (info.reason ? info.reason + ' ' : '') + 'Jugada de libro de aperturas.', evalCp: 0, winProb: 0.5, timeMs: Date.now() - t0 }, nn: this.nnView(chess) };
      }
    }

    const depthBonus = info.adaptive && prof && prof.style === 'preciso' && level < 5 ? 1 : 0;
    let mv, evalCp = 0, extra = {};
    if (model === 'random') {
      const caps = legal.filter((m) => m.captured);
      mv = caps.length && Math.random() < 0.6 ? pick(caps) : pick(legal);
      evalCp = scan(chess).cp;
      info.reason ||= 'Elige al azar, prefiriendo capturas.';
    } else if (model === 'mcts') {
      const r = mcts(chess, this.net, { sims: L.sims, timeMs: Math.min(L.time, maxMs), temperature: L.mctsT });
      mv = legal.find((m) => m.from === r.move.from && m.to === r.move.to && m.promotion === r.move.promotion);
      evalCp = vToCp(r.vWhite);
      extra = { sims: r.sims, top: r.top };
      info.reason ||= `MCTS: ${r.sims} simulaciones guiadas por la red de valor.`;
    } else {
      const evalFn = model === 'neural' ? this.neuralEval : evalClassic;
      const r = search(chess, { evalFn, maxDepth: clamp(L.depth + depthBonus, 1, 8), timeMs: Math.min(L.time * (1 + depthBonus), maxMs), rootScores: L.temp > 0, temperature: L.temp });
      mv = legal.find((m) => m.from === r.move.from && m.to === r.move.to && m.promotion === r.move.promotion);
      evalCp = r.score;
      extra = { depth: r.depth, nodes: r.nodes, pv: r.pv.slice(0, 6) };
      info.reason ||= `Alfa-beta a profundidad ${r.depth} (${r.nodes} nodos) con evaluación ${model === 'neural' ? 'de la red neuronal' : 'clásica'}.`;
    }
    const after = new Chess(req.fen); after.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
    const mate = Math.abs(evalCp) > MATE - 200;
    return {
      ...strip(mv),
      info: { ...info, usedModel: info.usedModel || model, ...extra, evalCp: Math.round(evalCp), mate: mate ? Math.sign(evalCp) * (MATE - Math.abs(evalCp)) : null, winProb: +winProb(clamp(evalCp, -3000, 3000)).toFixed(3), timeMs: Date.now() - t0 },
      nn: this.nnView(after),
    };
  }

  nnView(chess) {
    const v = this.net.predict(features(chess));
    return { value: +v.toFixed(3), ...this.net.activations() };
  }
}
