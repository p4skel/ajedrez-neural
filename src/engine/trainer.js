// Aprendizaje: destilación inicial, autojuego con TD(λ) y actualización con partidas reales.
import { Chess } from 'chess.js';
import { features, scan, evalClassic, materialCp, mirror } from './eval.js';
import { search } from './search.js';

const cpToV = (cp) => Math.tanh(cp / 400);
export const vToCp = (v) => 400 * Math.atanh(Math.max(-0.985, Math.min(0.985, v)));

/** Fase 1 (supervisada): la red imita la evaluación clásica sobre posiciones de partidas aleatorias. */
export function distill(net, { playouts = 500, epochs = 10, lr = 0.01, log = () => {} } = {}) {
  const data = [];
  for (let g = 0; g < playouts; g++) {
    const ch = new Chess();
    const len = 2 + Math.floor(Math.pow(Math.random(), 1.5) * 90);
    for (let p = 0; p < len; p++) {
      const mv = ch.moves();
      if (!mv.length) break;
      // mitad aleatorio, mitad "capturar si se puede" para obtener desequilibrios de material realistas
      const caps = mv.filter((m) => m.includes('x'));
      ch.move(caps.length && Math.random() < 0.5 ? caps[Math.floor(Math.random() * caps.length)] : mv[Math.floor(Math.random() * mv.length)]);
      if (Math.random() < 0.35) { const s = scan(ch); data.push([s.idx, cpToV(s.cp)], [mirror(s.idx), -cpToV(s.cp)]); }
    }
  }
  for (let e = 0; e < epochs; e++) {
    for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; }
    let loss = 0;
    const l = lr * Math.pow(0.6, e);
    for (const [idx, t] of data) loss += net.train(idx, t, l);
    log(`destilación época ${e + 1}/${epochs}: pérdida=${(loss / data.length).toFixed(5)} (${data.length} posiciones)`);
  }
  net.meta.distilled = true;
  net.meta.updates += data.length * epochs;
  return data.length;
}

/** Actualización TD(λ): reajusta V(s_t) hacia el retorno-λ hasta el resultado final z (blancas +1). */
export function tdUpdate(net, trajectory, z, { lambda = 0.7, lr = 0.003, epochs = 1 } = {}) {
  if (trajectory.length < 2) return 0;
  let loss = 0;
  for (let e = 0; e < epochs; e++) {
    const V = trajectory.map((idx) => net.predict(idx));
    const G = new Array(trajectory.length);
    G[trajectory.length - 1] = z;
    for (let t = trajectory.length - 2; t >= 0; t--) G[t] = (1 - lambda) * V[t + 1] + lambda * G[t + 1];
    for (let t = 0; t < trajectory.length - 1; t++) { loss += net.train(trajectory[t], G[t], lr); net.train(mirror(trajectory[t]), -G[t], lr); }
  }
  net.meta.updates += trajectory.length * epochs;
  return loss / (trajectory.length * epochs);
}

export function outcome(chess, ply, maxPlies) {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -1 : 1;
  if (chess.isDraw()) return 0;
  if (ply >= maxPlies) { const m = materialCp(chess); return Math.abs(m) > 300 ? Math.sign(m) * 0.5 : 0; }
  return null;
}

/** Partida de autojuego. La red juega con búsqueda de 1 capa + quietud; opcionalmente contra el evaluador clásico. */
export function selfPlayGame(net, { epsilon = 0.08, vsClassic = false, maxPlies = 100 } = {}) {
  const chess = new Chess();
  const traj = [features(chess)];
  const netEval = (c) => vToCp(net.predict(features(c)));
  const netSide = vsClassic ? (Math.random() < 0.5 ? 'w' : 'b') : null;
  let z = null, ply = 0;
  while ((z = outcome(chess, ply, maxPlies)) === null) {
    const moves = chess.moves({ verbose: true });
    let mv;
    if (Math.random() < epsilon) mv = moves[Math.floor(Math.random() * moves.length)];
    else {
      const useNet = !vsClassic || chess.turn() === netSide;
      mv = search(chess, { evalFn: useNet ? netEval : evalClassic, maxDepth: 1, timeMs: 400, rootScores: true, temperature: 40 }).move;
    }
    chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
    traj.push(features(chess));
    ply++;
  }
  return { traj, z, plies: ply, netSide };
}

/** Reconstruye la trayectoria de rasgos de una partida (lista SAN) y devuelve el resultado si es válida. */
export function replay(sans, startFen) {
  const chess = startFen ? new Chess(startFen) : new Chess();
  const traj = [features(chess)];
  for (const san of sans) { chess.move(san); traj.push(features(chess)); }
  return { traj, chess };
}
