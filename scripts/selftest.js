// Pruebas de humo del motor: node scripts/selftest.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { Engine } from '../src/engine/agent.js';
import { Net } from '../src/engine/nn.js';

const net = JSON.parse(fs.readFileSync(new URL('../models/base-weights.json', import.meta.url)));
const eng = new Engine(net);
const t = (name, fn) => { try { fn(); console.log('✔', name); } catch (e) { console.error('✘', name, e.message); process.exitCode = 1; } };

t('red: el gradiente reduce el error', () => {
  const n = new Net(); const idx = [1, 70, 200, 768];
  const a = n.train(idx, 0.7, 0.05); for (let i = 0; i < 50; i++) n.train(idx, 0.7, 0.05);
  assert.ok(n.train(idx, 0.7, 0.05) < a);
});
t('red: serialización ida y vuelta', () => {
  const n2 = Net.fromJSON(JSON.parse(JSON.stringify(eng.net.toJSON())));
  assert.equal(n2.predict([5, 100, 768]), eng.net.predict([5, 100, 768]));
});
const mateIn1 = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
for (const model of ['classic', 'neural', 'mcts']) {
  t(`${model} encuentra mate en 1`, () => {
    const r = eng.chooseMove({ fen: mateIn1, model, level: 4, history: [] });
    assert.equal(r.san, 'Ra8#');
  });
}
t('clásico gana una dama colgada', () => {
  const r = eng.chooseMove({ fen: 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', model: 'classic', level: 3, history: ['e4', 'e5', 'Nf3', 'Qh4'] });
  assert.ok(['Nxh4'].includes(r.san), r.san);
});
t('adaptativo devuelve perfil y jugada legal', () => {
  const hist = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5'];
  const c = new Chess(); hist.forEach((m) => c.move(m));
  const r = eng.chooseMove({ fen: c.fen(), model: 'adaptive', level: 2, history: hist });
  assert.ok(r.info.profile && c.moves().includes(r.san));
});
t('partida completa nivel 1 vs 1 termina con jugadas legales', () => {
  const c = new Chess();
  for (let i = 0; i < 40 && !c.isGameOver(); i++) {
    const r = eng.chooseMove({ fen: c.fen(), model: ['classic', 'neural', 'mcts', 'random'][i % 4], level: 1, history: c.history() });
    c.move({ from: r.from, to: r.to, promotion: r.promotion });
  }
});
