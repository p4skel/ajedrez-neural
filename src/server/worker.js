import { parentPort } from 'node:worker_threads';
import { Engine } from '../engine/agent.js';

let engine = null;
parentPort.on('message', (msg) => {
  try {
    if (msg.type === 'weights') {
      if (engine) engine.setNet(msg.net); else engine = new Engine(msg.net);
      return;
    }
    if (msg.type === 'move') parentPort.postMessage({ id: msg.id, result: engine.chooseMove(msg.req) });
  } catch (e) {
    parentPort.postMessage({ id: msg.id, error: e.message });
  }
});
