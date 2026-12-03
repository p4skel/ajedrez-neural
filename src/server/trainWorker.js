import { parentPort } from 'node:worker_threads';
import { Net } from '../engine/nn.js';
import { selfPlayGame, tdUpdate } from '../engine/trainer.js';

let stop = false;
parentPort.on('message', async (msg) => {
  if (msg.type === 'stop') { stop = true; return; }
  if (msg.type !== 'start') return;
  stop = false;
  const net = Net.fromJSON(msg.net);
  const stats = { w: 0, b: 0, d: 0, loss: 0 };
  let g = 0;
  for (; g < msg.games && !stop; g++) {
    const r = selfPlayGame(net, { vsClassic: g % 2 === 1, epsilon: 0.1 });
    const loss = tdUpdate(net, r.traj, r.z, { lr: 0.002, epochs: 2 });
    net.meta.games++;
    stats[r.z > 0 ? 'w' : r.z < 0 ? 'b' : 'd']++;
    stats.loss = +(stats.loss * 0.9 + loss * 0.1).toFixed(5);
    const last = g === msg.games - 1;
    parentPort.postMessage({ type: 'progress', game: g + 1, games: msg.games, stats, net: (g + 1) % 5 === 0 || last ? net.toJSON() : undefined });
    await new Promise((r2) => setImmediate(r2));
  }
  parentPort.postMessage({ type: 'done', game: g, net: net.toJSON(), stopped: stop });
});
