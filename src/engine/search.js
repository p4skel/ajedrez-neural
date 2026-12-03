// Búsqueda alfa-beta (negamax) con profundización iterativa, búsqueda de quietud y ordenación de jugadas.
import { PIECE_VALUE } from './eval.js';

export const MATE = 100000;
class Timeout extends Error {}

function orderScore(m) {
  let s = 0;
  if (m.captured) s += 10000 + 10 * PIECE_VALUE[m.captured] - PIECE_VALUE[m.piece];
  if (m.promotion) s += 9000;
  if (m.san.endsWith('+') || m.san.endsWith('#')) s += 50;
  return s;
}
const byOrder = (a, b) => b._o - a._o;
function sorted(moves) { for (const m of moves) m._o = orderScore(m); return moves.sort(byOrder); }

/**
 * @param chess  instancia chess.js (se restaura al terminar)
 * @param evalFn (chess) => centipeones desde el punto de vista de las blancas
 * @returns {{move, score, depth, nodes, pv, rootScores}} score en cp desde las blancas
 */
export function search(chess, { evalFn, maxDepth = 3, timeMs = 1000, rootScores = false, temperature = 0, random = Math.random }) {
  const sign = () => (chess.turn() === 'w' ? 1 : -1);
  const stat = () => sign() * evalFn(chess);
  const t0 = Date.now(), deadline = t0 + timeMs;
  let nodes = 0, made = 0, aborted = false;
  const make = (m) => { chess.move({ from: m.from, to: m.to, promotion: m.promotion }); made++; };
  const unmake = () => { chess.undo(); made--; };
  const tick = () => { if ((++nodes & 511) === 0 && Date.now() > deadline) throw new Timeout(); };

  function qs(alpha, beta, qd) {
    tick();
    const stand = stat();
    if (qd >= 6) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const caps = sorted(chess.moves({ verbose: true }).filter((m) => m.captured || m.promotion));
    for (const m of caps) {
      make(m);
      const sc = -qs(-beta, -alpha, qd + 1);
      unmake();
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  function nm(depth, alpha, beta, ply, pv) {
    tick();
    const moves = chess.moves({ verbose: true });
    if (moves.length === 0) return chess.inCheck() ? -MATE + ply : 0;
    if (depth <= 0) {
      if (chess.inCheck() && ply < 14) depth = 1; else return qs(alpha, beta, 0);
    }
    sorted(moves);
    const child = [];
    let best = -Infinity;
    for (const m of moves) {
      make(m);
      child.length = 0;
      const sc = -nm(depth - 1, -beta, -alpha, ply + 1, child);
      unmake();
      if (sc > best) {
        best = sc;
        if (sc > alpha) { alpha = sc; pv.length = 0; pv.push(m.san, ...child); }
        if (alpha >= beta) break;
      }
    }
    return best;
  }

  const rootMoves = sorted(chess.moves({ verbose: true }));
  const result = { move: rootMoves[0], score: 0, depth: 0, nodes: 0, pv: [], rootScores: [] };
  if (rootMoves.length === 1) { result.pv = [rootMoves[0].san]; result.score = sign() * stat(); return result; }
  const rootSign = sign();

  try {
    for (let d = 1; d <= maxDepth; d++) {
      let alpha = -Infinity;
      const scores = [];
      let bestMove = null, bestScore = -Infinity, bestPv = [];
      for (const m of rootMoves) {
        make(m);
        let sc;
        if (chess.isDraw()) sc = 0; // repetición, 50 jugadas, tablas
        else {
          const pv = [];
          sc = -nm(d - 1, rootScores ? -Infinity : -Infinity, rootScores ? Infinity : -alpha, 1, pv);
          m._pv = [m.san, ...pv];
        }
        unmake();
        scores.push({ m, sc });
        if (sc > bestScore) { bestScore = sc; bestMove = m; bestPv = m._pv || [m.san]; if (!rootScores && sc > alpha) alpha = sc; }
      }
      // iteración completada
      rootMoves.sort((a, b) => (scores.find((x) => x.m === b)?.sc ?? -Infinity) - (scores.find((x) => x.m === a)?.sc ?? -Infinity));
      result.move = bestMove; result.score = bestScore * rootSign; result.depth = d; result.pv = bestPv;
      result.rootScores = scores.map((x) => ({ san: x.m.san, from: x.m.from, to: x.m.to, promotion: x.m.promotion, cp: x.sc * rootSign, m: x.m }));
      if (Math.abs(bestScore) > MATE - 200) break;
      if (Date.now() - t0 > timeMs * 0.45) break;
    }
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
    aborted = true;
  } finally {
    while (made > 0) unmake();
  }
  result.nodes = nodes; result.aborted = aborted;

  // Selección con temperatura (suaviza el nivel de juego): softmax sobre puntuaciones de todas las jugadas.
  if (temperature > 0 && rootScores && result.rootScores.length > 1) {
    const mine = result.rootScores.map((x) => ({ ...x, v: x.cp * rootSign }));
    const mx = Math.max(...mine.map((x) => x.v));
    const w = mine.map((x) => Math.exp((x.v - mx) / temperature));
    let r = random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < mine.length; i++) { r -= w[i]; if (r <= 0) { result.move = mine[i].m; result.pv = [mine[i].san]; result.score = mine[i].cp; break; } }
  }
  return result;
}
