// MCTS tipo PUCT guiado por la red de valor: los "priors" de política salen de evaluar cada hijo
// con la red (softmax), y las hojas se valoran con la red (sin simulaciones aleatorias).
import { scan } from './eval.js';

class Node {
  constructor(move, mover, prior) { this.move = move; this.mover = mover; this.prior = prior; this.N = 0; this.W = 0; this.children = null; this.terminal = null; }
}

function moverValue(vWhite, mover) { return mover === 'w' ? vWhite : -vWhite; }

export function mcts(chess, net, { sims = 400, timeMs = 1500, cpuct = 1.4, temperature = 0, random = Math.random }) {
  const t0 = Date.now();
  const root = new Node(null, chess.turn() === 'w' ? 'b' : 'w', 1);
  const evalWhite = () => { const s = scan(chess); return 0.75 * net.predict(s.idx) + 0.25 * Math.tanh(s.cp / 400); };

  function expand(node) {
    const moves = chess.moves({ verbose: true });
    node.children = [];
    const vals = [];
    for (const m of moves) {
      chess.move({ from: m.from, to: m.to, promotion: m.promotion });
      const c = new Node(m, m.color, 0);
      if (chess.isCheckmate()) { c.init = 1; c.terminal = 1; }
      else if (chess.isDraw()) { c.init = 0; c.terminal = 0; }
      else c.init = moverValue(evalWhite(), m.color);
      chess.undo();
      vals.push(c.init);
      node.children.push(c);
    }
    const mx = Math.max(...vals), T = 0.25;
    let z = 0;
    const ex = vals.map((u) => { const e = Math.exp((u - mx) / T); z += e; return e; });
    node.children.forEach((c, i) => { c.prior = ex[i] / z; });
  }

  function simulate() {
    const path = [root];
    let node = root, made = 0, v;
    for (;;) {
      if (node !== root && node.terminal !== null) { v = node.terminal; break; }
      if (!node.children) { expand(node); v = node.init; break; }
      const sq = Math.sqrt(node.N + 1);
      let sel = null, bs = -Infinity;
      for (const c of node.children) {
        const q = c.N ? c.W / c.N : c.init;
        const sc = q + cpuct * c.prior * sq / (1 + c.N);
        if (sc > bs) { bs = sc; sel = c; }
      }
      chess.move({ from: sel.move.from, to: sel.move.to, promotion: sel.move.promotion }); made++;
      node = sel; path.push(node);
    }
    for (let i = path.length - 1; i >= 0; i--) { path[i].N++; path[i].W += v; v = -v; }
    while (made-- > 0) chess.undo();
  }

  expand(root);
  let it = 0;
  while (it < sims && (it & 15 || Date.now() - t0 < timeMs)) { simulate(); it++; }
  if (root.children.length === 0) return null;

  const total = root.children.reduce((a, c) => a + c.N, 0) || 1;
  const ranked = [...root.children].sort((a, b) => b.N - a.N);
  let pick = ranked[0];
  if (temperature > 0) {
    const w = ranked.map((c) => Math.pow(c.N + 1e-3, 1 / temperature));
    let r = random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < ranked.length; i++) { r -= w[i]; if (r <= 0) { pick = ranked[i]; break; } }
  }
  const q = pick.N ? pick.W / pick.N : pick.init; // desde el mover
  const vWhite = pick.mover === 'w' ? q : -q;
  return {
    move: pick.move, sims: it, vWhite,
    top: ranked.slice(0, 5).map((c) => ({ san: c.move.san, share: +(c.N / total).toFixed(3), q: +(c.N ? c.W / c.N : c.init).toFixed(3) })),
  };
}
