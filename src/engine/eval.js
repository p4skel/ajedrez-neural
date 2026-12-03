// Evaluación clásica (material + tablas de casillas) y extracción de rasgos para la red neuronal.
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const PIECE_IDX = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };

// Tablas desde el punto de vista de las blancas (fila 0 = octava fila).
const PST = {
  p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5,
      0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
      -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
      -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
      -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
      0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
      -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
  kEnd: [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30,
         -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50],
};

export const N_IN = 769; // 12*64 piezas-casillas + turno

/** Recorre el tablero una vez: devuelve centipeones (blancas +) y los índices activos para la red. */
export function scan(chess) {
  const board = chess.board();
  const idx = [];
  let cp = 0, nonPawn = 0, bishopsW = 0, bishopsB = 0;
  let kingW = -1, kingB = -1;
  for (let r = 0; r < 8; r++) {
    const row = board[r];
    for (let c = 0; c < 8; c++) {
      const s = row[c];
      if (!s) continue;
      const white = s.color === 'w';
      const sq = r * 8 + c;
      idx.push(((white ? 0 : 6) + PIECE_IDX[s.type]) * 64 + sq);
      if (s.type === 'k') { if (white) kingW = sq; else kingB = sq; continue; }
      const psq = white ? sq : (7 - r) * 8 + c;
      const v = VAL[s.type] + PST[s.type][psq];
      cp += white ? v : -v;
      if (s.type !== 'p') nonPawn += VAL[s.type];
      if (s.type === 'b') { if (white) bishopsW++; else bishopsB++; }
    }
  }
  const kt = nonPawn <= 2600 ? PST.kEnd : PST.k;
  if (kingW >= 0) cp += kt[kingW];
  if (kingB >= 0) cp -= kt[(7 - (kingB >> 3)) * 8 + (kingB & 7)];
  // Remate: con ventaja clara y poco material, empujar al rey rival al borde y acercar el propio.
  if (kingW >= 0 && kingB >= 0 && nonPawn <= 2600 && Math.abs(cp) > 250) {
    const strong = cp > 0 ? 1 : -1, ek = strong > 0 ? kingB : kingW, ok = strong > 0 ? kingW : kingB;
    const er = ek >> 3, ec = ek & 7, orr = ok >> 3, oc = ok & 7;
    const edge = Math.abs(er - 3.5) + Math.abs(ec - 3.5);
    cp += strong * (10 * edge + 4 * (14 - Math.abs(er - orr) - Math.abs(ec - oc)));
  }
  if (bishopsW >= 2) cp += 30;
  if (bishopsB >= 2) cp -= 30;
  if (chess.turn() === 'w') idx.push(768);
  return { cp, idx };
}

export function features(chess) {
  const idx = [];
  const board = chess.board();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const s = board[r][c];
    if (s) idx.push(((s.color === 'w' ? 0 : 6) + PIECE_IDX[s.type]) * 64 + r * 8 + c);
  }
  if (chess.turn() === 'w') idx.push(768);
  return idx;
}

export function evalClassic(chess) { return scan(chess).cp; }

export function materialCp(chess) {
  let m = 0;
  for (const row of chess.board()) for (const s of row) if (s) m += s.color === 'w' ? VAL[s.type] : -VAL[s.type];
  return m;
}

export const PIECE_VALUE = VAL;

/** Posición espejo (colores intercambiados, tablero invertido): su valor es el opuesto. Sirve para aumentar datos. */
export function mirror(idx) {
  const out = [];
  let white = false;
  for (const i of idx) {
    if (i === 768) { white = true; continue; }
    const pc = (i / 64) | 0, sq = i % 64;
    const col = pc < 6 ? 0 : 1, type = pc % 6;
    out.push(((col ? 0 : 6) + type) * 64 + ((7 - (sq >> 3)) * 8 + (sq & 7)));
  }
  if (!white) out.push(768);
  return out;
}
