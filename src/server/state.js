// Persistencia sencilla en disco (pesos de la red + estadísticas y tabla del bandido).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Net } from '../engine/nn.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA_DIR = process.env.DATA_DIR || path.join(root, 'data');
const BASE = path.join(root, 'models', 'base-weights.json');

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeAtomic(file, obj) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, file); return true; }
  catch (e) { console.warn('No se pudo persistir', file, e.message); return false; }
}

export function loadNet() {
  const j = readJson(path.join(DATA_DIR, 'weights.json')) || readJson(BASE);
  if (!j) { console.warn('Sin pesos base: se usa una red sin entrenar'); return new Net(); }
  try { return Net.fromJSON(j); } catch (e) { console.warn('Pesos inválidos, usando base:', e.message); return Net.fromJSON(readJson(BASE)); }
}
export const saveNet = (net) => writeAtomic(path.join(DATA_DIR, 'weights.json'), net.toJSON());
export const resetNet = () => { try { fs.rmSync(path.join(DATA_DIR, 'weights.json'), { force: true }); } catch {} return loadNet(); };

const defaults = () => ({ games: 0, humanWins: 0, agentWins: 0, draws: 0, bandit: {} });
export const loadState = () => ({ ...defaults(), ...(readJson(path.join(DATA_DIR, 'state.json')) || {}) });
export const saveState = (s) => writeAtomic(path.join(DATA_DIR, 'state.json'), s);
