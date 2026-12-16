// Рассчитывает точные таблицы мата для раздела Endgames: data/endings/<набор>.gz.
// Идём от матов назад: сначала все маты, потом позиции, из которых к ним ведёт один ход, и так далее.
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { SETS } from '../js/endgames.js';
import { TABLE_SIZE, tableIndex } from '../js/tablebase.js';

const file = (s) => s & 7;
const rank = (s) => s >> 3;
const steps = (dirs, far) => Array.from({ length: 64 }, (_, s) => dirs.map(([df, dr]) => {
  const ray = [];
  for (let f = file(s) + df, r = rank(s) + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
    ray.push(r * 8 + f);
    if (!far) break;
  }
  return ray;
}).filter((ray) => ray.length));

const LINES = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const DIAGONALS = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const RAYS = {
  k: steps([...LINES, ...DIAGONALS], false),
  q: steps([...LINES, ...DIAGONALS], true),
  r: steps(LINES, true),
  b: steps(DIAGONALS, true),
  n: steps([[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]], false),
};
const near = Array.from({ length: 64 }, (_, s) => new Set([s, ...RAYS.k[s].flat()]));

const solved = new Map();
const solve = (pieces) => {
  if (!solved.has(pieces)) solved.set(pieces, compute(pieces));
  return solved.get(pieces);
};

/**
 * Возвращает { table, white, max }: table[tableIndex] = 1 + ходов белых до мата при ходе чёрных; 0 — мата нет.
 * white — то же при ходе белых, по номеру позиции.
 */
function compute(pieces) {
  const types = [...pieces];
  const n = types.length;
  // Чем играть, если фигуру i взяли: одним ферзём или ладьёй мат ещё ставится, слоном или конём нет.
  const rest = types.map((_, i) => (n === 2 && 'qr'.includes(types[1 - i]) ? solve(types[1 - i]).white : null));
  const size = 64 ** (n + 2);
  const white = new Uint8Array(size);        // ход белых: 1 + ходов до мата
  const black = new Uint8Array(size);        // ход чёрных: 1 + ходов до мата
  // Позиция: p[0] — чёрный король, p[1] — белый король, дальше фигуры.
  const p = new Array(n + 2);
  const code = () => p.reduce((c, s) => c * 64 + s, 0);
  const decode = (c) => { for (let i = n + 1; i >= 0; i--) { p[i] = c & 63; c = Math.floor(c / 64); } };
  const distinct = () => new Set(p).size === p.length;

  /** Бьют ли белые поле s. Чёрный король линии не загораживает: он сам с них уходит. skip — взятая фигура. */
  const attacked = (s, skip = -1) => {
    if (near[p[1]].has(s)) return true;
    for (let i = 0; i < n; i++) {
      if (i === skip) continue;
      for (const ray of RAYS[types[i]][p[i + 2]]) {
        for (const x of ray) {
          if (x === s) return true;
          if (p.indexOf(x, 1) > 0) break;
        }
      }
    }
    return false;
  };

  /** При ходе чёрных: 0 — мата ещё нет, 1 — мат, иначе самый долгий ответ. */
  const judgeBlack = () => {
    const king = p[0];
    let worst = 0;
    for (const [to] of RAYS.k[king]) {
      const taken = p.indexOf(to, 1) - 2;
      if (taken >= 0) {
        if (attacked(to, taken)) continue;
        const value = rest[taken]?.[(to * 64 + p[1]) * 64 + p[3 - taken]];
        if (!value) return 0;                // взял фигуру и спасся
        worst = Math.max(worst, value);
        continue;
      }
      if (attacked(to)) continue;
      p[0] = to;
      const value = white[code()];
      p[0] = king;
      if (!value) return 0;
      worst = Math.max(worst, value);
    }
    if (worst) return worst;
    return attacked(king) ? 1 : 0;           // ходов нет: мат или пат
  };

  const waiting = [];                        // позиции, которые решатся на известной глубине
  const settle = (c, value) => { (waiting[value] ??= []).push(c); };
  const canLosePiece = rest.some(Boolean);
  for (let c = 0; c < size; c++) {
    decode(c);
    if (!distinct() || near[p[0]].has(p[1])) continue;
    // Мат возможен только королю на краю доски; в центре король может быть вынужден взять фигуру.
    if (!canLosePiece && file(p[0]) % 7 && rank(p[0]) % 7) continue;
    const value = judgeBlack();
    if (value) settle(c, value);
  }

  let max = 0;
  for (let depth = 1; depth < waiting.length; depth++) {
    const frontier = (waiting[depth] ?? []).filter((c) => !black[c]);
    for (const c of frontier) black[c] = depth;
    // Белые ходят в позицию из frontier: отступаем белой фигурой назад.
    const fresh = [];
    for (const c of frontier) {
      decode(c);
      for (let i = 1; i < n + 2; i++) {
        const from = p[i];
        for (const ray of (i === 1 ? RAYS.k : RAYS[types[i - 2]])[from]) {
          for (const s of ray) {
            if (p.includes(s)) break;
            p[i] = s;
            const w = code();
            // При ходе белых чёрный король не может стоять под шахом.
            if (!white[w] && !near[p[0]].has(p[1]) && !attacked(p[0])) { white[w] = depth + 1; fresh.push(w); }
            p[i] = from;
          }
        }
      }
    }
    // Чёрный король пришёл в такую позицию: проверяем, остались ли у него другие ходы.
    for (const w of fresh) {
      decode(w);
      const to = p[0];
      for (const [s] of RAYS.k[to]) {
        if (p.includes(s) || near[p[1]].has(s)) continue;
        p[0] = s;
        const c = code();
        const value = black[c] ? 0 : judgeBlack();
        if (value) settle(c, value);
        p[0] = to;
      }
    }
    if (fresh.length) max = depth;
  }

  const table = new Uint8Array(TABLE_SIZE(pieces));
  for (let c = 0; c < size; c++) {
    if (!black[c]) continue;
    decode(c);
    table[tableIndex(p[0], p[1], p.slice(2), pieces)] = black[c];
  }
  return { table, white, max };
}

const out = new URL('../data/endings/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const set of SETS) {
  const started = Date.now();
  const { table, max } = solve(set.pieces);
  const packed = gzipSync(table, { level: 9 });
  writeFileSync(new URL(`${set.pieces.toUpperCase()}.gz`, out), packed);
  console.log(`${set.id}: мат не дольше ${max} ходов, ${Math.round(packed.length / 1024)} КБ, ${Math.round((Date.now() - started) / 1000)} с`);
}
