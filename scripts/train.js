// Entrenamiento por línea de comandos: node scripts/train.js [--games 40] [--playouts 600] [--out models/base-weights.json] [--from archivo]
import fs from 'node:fs';
import { Net } from '../src/engine/nn.js';
import { distill, selfPlayGame, tdUpdate } from '../src/engine/trainer.js';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const games = +arg('games', 40), playouts = +arg('playouts', 600), out = arg('out', 'models/base-weights.json'), from = arg('from', null);

const net = from ? Net.fromJSON(JSON.parse(fs.readFileSync(from))) : new Net();
if (!from) { console.log('Fase 1: destilación'); distill(net, { playouts, log: console.log }); }
console.log(`Fase 2: autojuego TD(λ) (${games} partidas)`);
const t0 = Date.now(), tally = { w: 0, b: 0, d: 0 };
for (let g = 0; g < games; g++) {
  const r = selfPlayGame(net, { vsClassic: g % 2 === 1, epsilon: 0.1 });
  const loss = tdUpdate(net, r.traj, r.z, { lr: 0.002, epochs: 2 });
  net.meta.games++;
  tally[r.z > 0 ? 'w' : r.z < 0 ? 'b' : 'd']++;
  console.log(`partida ${g + 1}/${games} plies=${r.plies} z=${r.z} pérdida=${loss.toFixed(4)} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
net.meta.version = (net.meta.version || 1) + 1;
fs.writeFileSync(out, JSON.stringify(net.toJSON()));
console.log('Guardado en', out, tally);
