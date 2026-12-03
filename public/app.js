import { Chess } from '/vendor/chess.js';

const $ = (id) => document.getElementById(id);
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const STYLE_ES = { impreciso: 'impreciso', preciso: 'preciso', agresivo: 'agresivo', pasivo: 'pasivo', desconocido: 'desconocido' };

let chess = new Chess();
let human = 'w', flipped = false, selected = null, targets = [], last = null, hintMove = null;
let thinking = false, over = false, usage = [], undoUsed = false, gameToken = 0, models = {};
const save = (k, v) => { try { localStorage.setItem('ajedrez.' + k, v); } catch {} };
const load = (k, d) => { try { return localStorage.getItem('ajedrez.' + k) ?? d; } catch { return d; } };

// ---------------- tablero
const boardEl = $('board');
function sqName(i) { const f = flipped ? 7 - (i % 8) : i % 8, r = flipped ? 7 - ((i / 8) | 0) : (i / 8) | 0; return 'abcdefgh'[f] + (8 - r); }

function render() {
  boardEl.replaceChildren();
  const pos = Object.fromEntries(chess.board().flat().filter(Boolean).map((p) => [p.square, p]));
  const kingSq = chess.inCheck() ? Object.values(pos).find((p) => p.type === 'k' && p.color === chess.turn())?.square : null;
  for (let i = 0; i < 64; i++) {
    const name = sqName(i), f = 'abcdefgh'.indexOf(name[0]), r = +name[1];
    const d = document.createElement('div');
    d.className = 'sq ' + ((f + r) % 2 ? 'l' : 'd');
    d.dataset.sq = name;
    if (last && (last.from === name || last.to === name)) d.classList.add('last');
    if (selected === name || (hintMove && (hintMove.from === name || hintMove.to === name))) d.classList.add('sel');
    if (kingSq === name) d.classList.add('chk');
    const t = targets.find((m) => m.to === name);
    if (t) d.classList.add('mv', ...(t.captured ? ['cap'] : []));
    if (i % 8 === 0) { const c = document.createElement('span'); c.className = 'c r'; c.textContent = r; d.append(c); }
    if ((i / 8 | 0) === 7) { const c = document.createElement('span'); c.className = 'c f'; c.textContent = name[0]; d.append(c); }
    const p = pos[name];
    if (p) { const s = document.createElement('span'); s.className = 'pc ' + p.color; s.textContent = GLYPH[p.type] + '︎'; d.append(s); }
    boardEl.append(d);
  }
  renderMoves(); renderCaptured(); renderStatus();
}

function renderMoves() {
  const h = chess.history(), ol = $('moves');
  ol.replaceChildren();
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    for (const [cls, txt] of [['n', i / 2 + 1 + '.'], ['', h[i]], ['', h[i + 1] || '']]) { const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = txt; li.append(s); }
    ol.append(li);
  }
  ol.scrollTop = ol.scrollHeight;
}

function renderCaptured() {
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 }, miss = { w: { ...start }, b: { ...start } };
  for (const p of chess.board().flat()) if (p && p.type !== 'k') miss[p.color][p.type]--;
  const glyphs = (col) => Object.entries(miss[col]).filter(([, n]) => n > 0).map(([t, n]) => (GLYPH[t] + '\uFE0E').repeat(n)).join('');
  const worth = (col) => Object.entries(miss[col]).reduce((a, [t, n]) => a + n * VAL[t], 0);
  const opp = human === 'w' ? 'b' : 'w';
  const humanAdv = worth(opp) - worth(human); // material que he capturado menos el que me han capturado
  const humanCaps = glyphs(opp) + (humanAdv > 0 ? ` +${humanAdv}` : ''), agentCaps = glyphs(human) + (humanAdv < 0 ? ` +${-humanAdv}` : '');
  const humanBottom = flipped === (human === 'b');
  $('botName').textContent = humanBottom ? 'Tú' : 'Agente'; $('topName').textContent = humanBottom ? 'Agente' : 'Tú';
  $('botCaps').textContent = humanBottom ? humanCaps : agentCaps; $('topCaps').textContent = humanBottom ? agentCaps : humanCaps;
}

function renderStatus() {
  let t;
  if (over) t = $('status').textContent;
  else if (thinking) t = '🧠 El agente está pensando…';
  else t = (chess.turn() === human ? 'Tu turno' : 'Turno del agente') + (chess.inCheck() ? ' — ¡jaque!' : '');
  $('status').textContent = t;
}

// ---------------- interacción
let drag = null;
boardEl.addEventListener('pointerdown', (e) => {
  const sq = e.target.closest('.sq')?.dataset.sq;
  if (!sq || over || thinking || chess.turn() !== human) return;
  hintMove = null;
  if (selected && targets.some((m) => m.to === sq)) { attempt(selected, sq); return; }
  const p = chess.get(sq);
  if (p && p.color === human) {
    selected = sq; targets = chess.moves({ square: sq, verbose: true }); render();
    const g = document.createElement('div'); g.className = 'ghost pc ' + p.color; g.textContent = GLYPH[p.type] + '︎';
    g.style.left = e.clientX + 'px'; g.style.top = e.clientY + 'px'; g.style.display = 'none';
    document.body.append(g); drag = { from: sq, g, x: e.clientX, y: e.clientY, moved: false };
    boardEl.setPointerCapture(e.pointerId);
  } else { selected = null; targets = []; render(); }
});
boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
  if (drag.moved) { drag.g.style.display = 'block'; drag.g.style.left = e.clientX + 'px'; drag.g.style.top = e.clientY + 'px'; }
});
boardEl.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag; drag = null; d.g.remove();
  if (!d.moved) return;
  const sq = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.sq')?.dataset.sq;
  if (sq && sq !== d.from && targets.some((m) => m.to === sq)) attempt(d.from, sq);
});
boardEl.addEventListener('pointercancel', () => { if (drag) { drag.g.remove(); drag = null; } });

function attempt(from, to) {
  const cands = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!cands.length) return;
  if (cands.length > 1) {
    const box = $('promoBtns'); box.replaceChildren();
    for (const m of cands) {
      const b = document.createElement('button'); b.textContent = GLYPH[m.promotion] + '︎';
      b.onclick = () => { $('promo').close(); play(m); };
      box.append(b);
    }
    $('promo').showModal();
  } else play(cands[0]);
}

function play(m) {
  chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  last = { from: m.from, to: m.to }; selected = null; targets = []; hintMove = null;
  render();
  if (!checkEnd()) agentTurn();
}

function checkEnd() {
  if (!chess.isGameOver()) return false;
  over = true;
  let title, msg;
  if (chess.isCheckmate()) { const humanWon = chess.turn() !== human; title = humanWon ? '¡Ganaste! 🎉' : 'Jaque mate — gana el agente'; msg = humanWon ? 'Has vencido al agente.' : 'El agente aprenderá de esta partida.'; }
  else { title = 'Tablas'; msg = chess.isStalemate() ? 'Rey ahogado.' : chess.isThreefoldRepetition() ? 'Triple repetición.' : chess.isInsufficientMaterial() ? 'Material insuficiente.' : 'Regla de 50 jugadas.'; }
  $('status').textContent = title + ' — ' + msg;
  $('overTitle').textContent = title; $('overMsg').textContent = msg; $('over').showModal();
  learn();
  return true;
}

async function learn() {
  try {
    const body = { moves: chess.history(), agentColor: human === 'w' ? 'b' : 'w', usage: undoUsed ? [] : usage };
    const r = await fetch('/api/learn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (j.ok) { $('learn').dataset.flash = '1'; refreshStatus(); }
  } catch {}
}

// ---------------- agente
async function ask(model, level) {
  const r = await fetch('/api/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fen: chess.fen(), history: chess.history(), model, level }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Error del servidor');
  return j;
}

async function agentTurn() {
  if (over || chess.turn() === human) return;
  const token = gameToken;
  thinking = true; render();
  try {
    const out = await ask($('model').value, +$('level').value);
    if (token !== gameToken) return;
    thinking = false;
    showInsight(out);
    if (out.info.adaptive && ['classic', 'neural', 'mcts'].includes(out.info.usedModel)) usage.push({ style: out.info.style, model: out.info.usedModel });
    const m = chess.moves({ verbose: true }).find((x) => x.from === out.from && x.to === out.to && x.promotion === out.promotion);
    if (!m) throw new Error('Jugada ilegal recibida');
    chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    last = { from: m.from, to: m.to };
    render(); checkEnd();
  } catch (e) {
    if (token !== gameToken) return;
    thinking = false; render();
    $('status').textContent = '⚠ ' + e.message + ' — pulsa «Pista» o reintenta con Deshacer.';
    const retry = document.createElement('button'); retry.textContent = 'Reintentar'; retry.onclick = () => agentTurn();
    $('status').append(' ', retry);
  }
}

function showInsight(out) {
  const i = out.info;
  $('think').textContent = i.reason;
  const dl = $('insight'); dl.replaceChildren();
  const row = (k, v) => { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; dl.append(a, b); };
  row('Modelo', models[i.usedModel]?.name || i.usedModel);
  row('Nivel', i.level);
  if (i.depth) row('Profundidad', i.depth);
  if (i.nodes) row('Nodos', i.nodes.toLocaleString());
  if (i.sims) row('Simulaciones', i.sims);
  row('Evaluación', i.mate ? `Mate en ${Math.abs(i.mate)}` : (i.evalCp >= 0 ? '+' : '') + (i.evalCp / 100).toFixed(2));
  row('Prob. victoria blancas', Math.round(i.winProb * 100) + '%');
  row('Valor de la red', out.nn.value);
  row('Tiempo', i.timeMs + ' ms');
  if (i.pv?.length) row('Línea', i.pv.join(' '));
  $('evalfill').style.height = Math.round(i.winProb * 100) + '%';

  const pr = $('profile'); pr.replaceChildren();
  if (i.profile) {
    const p = i.profile, tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = 'Tu estilo: ' + STYLE_ES[p.style];
    const t = document.createElement('div'); t.className = 'hint'; t.textContent = `Precisión ${p.accuracy}% · agresividad ${Math.round(p.aggression * 100)}% · errores graves ${p.blunders}`;
    const bar = document.createElement('div'); bar.className = 'bar'; const fill = document.createElement('i'); fill.style.width = p.accuracy + '%'; bar.append(fill);
    pr.append(tag, t, bar);
  }
  const top = $('top'); top.replaceChildren();
  for (const t of i.top || []) {
    const l = document.createElement('div'); l.className = 'hint'; l.textContent = `${t.san} — ${Math.round(t.share * 100)}% visitas`;
    const b = document.createElement('div'); b.className = 'bar'; const f = document.createElement('i'); f.style.width = Math.round(t.share * 100) + '%'; b.append(f);
    top.append(l, b);
  }
  drawNN(out.nn);
}

function drawNN(nn) {
  const c = $('nn'), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  const layer = (arr, y, h) => {
    const mx = Math.max(0.001, ...arr), w = c.width / arr.length;
    arr.forEach((v, i) => { g.fillStyle = `hsl(${210 - 160 * (v / mx)} 80% ${25 + 40 * (v / mx)}%)`; g.fillRect(i * w, y, w - 1, h); });
  };
  layer(nn.l1, 4, 30); layer(nn.l2, 42, 26);
  g.fillStyle = '#8b93a1'; g.font = '10px system-ui'; g.fillText('capa 1 (64)  ·  capa 2 (32)  ·  valor de salida ' + nn.value, 4, 80);
}

// ---------------- controles
function newGame() {
  gameToken++; thinking = false; over = false; usage = []; undoUsed = false; hintMove = null;
  chess = new Chess(); selected = null; targets = []; last = null;
  let c = $('color').value; if (c === 'r') c = Math.random() < 0.5 ? 'w' : 'b';
  human = c; flipped = human === 'b';
  $('status').textContent = ''; $('think').textContent = 'Aún no ha movido.';
  $('insight').replaceChildren(); $('profile').replaceChildren(); $('top').replaceChildren();
  $('evalfill').style.height = '50%';
  render(); agentTurn();
}
$('newBtn').onclick = newGame;
$('flipBtn').onclick = () => { flipped = !flipped; render(); };
$('undoBtn').onclick = () => {
  if (thinking) return;
  const n = chess.turn() === human ? 2 : 1;
  for (let i = 0; i < n; i++) chess.undo();
  over = false; undoUsed = true; gameToken++; selected = null; targets = []; last = null; hintMove = null; $('status').textContent = ''; render();
  if (chess.turn() !== human) agentTurn();
};
$('hintBtn').onclick = async () => {
  if (over || thinking || chess.turn() !== human) return;
  $('status').textContent = '🧠 Calculando pista…';
  try { const o = await ask('neural', 4); hintMove = { from: o.from, to: o.to }; undoUsed = true; render(); $('status').textContent = `Pista: ${o.san}`; } catch (e) { $('status').textContent = '⚠ ' + e.message; }
};
$('resignBtn').onclick = () => { if (over) return; over = true; $('status').textContent = 'Has abandonado. (Las partidas abandonadas no se usan para aprender.)'; };
$('pgnBtn').onclick = async () => {
  const pgn = chess.pgn(); try { await navigator.clipboard.writeText(pgn); $('status').textContent = 'PGN copiado.'; } catch { prompt('PGN', pgn); }
};
$('level').oninput = () => { $('levelVal').textContent = $('level').value; save('level', $('level').value); };
$('model').onchange = () => { $('modelDesc').textContent = models[$('model').value]?.desc || ''; save('model', $('model').value); };
$('color').onchange = () => save('color', $('color').value);

// ---------------- aprendizaje / estado
async function refreshStatus() {
  try {
    const s = await (await fetch('/api/status')).json();
    $('netbadge').textContent = `red ${s.nn.arch} · ${s.nn.updates.toLocaleString()} actualizaciones`;
    $('learn').textContent = `Partidas con humanos: ${s.stats.games} (agente ${s.stats.agentWins} · tú ${s.stats.humanWins} · tablas ${s.stats.draws}). Partidas de autojuego: ${s.nn.games}. ` + (s.learning ? 'Aprendizaje en línea activo (TD-λ).' : 'Aprendizaje en línea desactivado.');
    renderBandit(s.bandit);
    const t = s.training;
    $('trainStatus').textContent = t.running ? `Entrenando: partida ${t.game}/${t.games}` + (t.stats ? ` (blancas ${t.stats.w} · negras ${t.stats.b} · tablas ${t.stats.d})` : '') : '';
    $('trainBtn').disabled = t.running || !s.trainEnabled;
    if (!s.trainEnabled) $('trainBtn').title = 'Deshabilitado en el servidor';
    if (t.running) setTimeout(refreshStatus, 2500);
    return s;
  } catch {}
}
function renderBandit(b) {
  const box = $('bandit'); box.replaceChildren();
  const styles = Object.keys(b);
  if (!styles.length) { box.textContent = 'Sin datos aún: juega partidas en modo Adaptativo.'; box.className = 'hint'; return; }
  const tb = document.createElement('table');
  const head = tb.insertRow(); for (const h of ['estilo', 'clásico', 'neuronal', 'mcts']) { const th = document.createElement('th'); th.textContent = h; head.append(th); }
  for (const s of styles) {
    const r = tb.insertRow(); r.insertCell().textContent = s;
    for (const m of ['classic', 'neural', 'mcts']) { const e = b[s][m]; r.insertCell().textContent = e ? `${(e.r / e.n).toFixed(2)} (${e.n})` : '—'; }
  }
  box.append(tb);
}
$('trainBtn').onclick = async () => {
  const r = await fetch('/api/train/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ games: 10 }) });
  if (!r.ok) { $('trainStatus').textContent = (await r.json()).error; return; }
  refreshStatus();
};

async function showDeployInfo() {
  try {
    const i = await (await fetch('/api/info')).json();
    $('deploy').textContent = [i.alumno && `Alumno: ${i.alumno}`, `Versión: ${i.version}`, `Atendida por el contenedor: ${i.host}`].filter(Boolean).join(' · ');
  } catch {}
}

(async function init() {
  showDeployInfo();
  const s = await refreshStatus();
  models = s?.models || { adaptive: { name: 'Adaptativo' } };
  const sel = $('model');
  for (const [k, v] of Object.entries(models)) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; sel.append(o); }
  sel.value = load('model', 'adaptive'); if (!models[sel.value]) sel.value = 'adaptive';
  $('level').value = load('level', '3'); $('levelVal').textContent = $('level').value;
  $('color').value = load('color', 'w');
  $('modelDesc').textContent = models[sel.value]?.desc || '';
  newGame();
})();
