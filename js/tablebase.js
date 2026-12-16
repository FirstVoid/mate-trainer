// Точные таблицы мата для раздела Endgames. Считает их tools/build-tables.mjs.
// В таблице для каждой позиции с ходом чёрных записано: 1 + сколько ходов белым до мата; 0 — мата нет.
import { Chess } from '../vendor/chess.js';

/* Доску можно повернуть и отразить, поэтому чёрного короля хватает на 10 полях: a1–d1–d4. */
const CORNER = new Map();
for (let f = 0; f < 4; f++) for (let r = 0; r <= f; r++) CORNER.set(r * 8 + f, CORNER.size);

export const TABLE_SIZE = (pieces) => CORNER.size * 64 ** (pieces.length + 1);

/** Поля — числа 0–63 (a1 = 0, h8 = 63), men — поля фигур в том же порядке, что буквы в pieces. */
export function tableIndex(blackKing, whiteKing, men, pieces) {
  const mirrorFile = (blackKing & 7) > 3;
  const mirrorRank = blackKing >> 3 > 3;
  const move = (s) => (mirrorFile ? s ^ 7 : s) ^ (mirrorRank ? 56 : 0);
  const king = move(blackKing);
  const flip = king >> 3 > (king & 7);
  const turn = (s) => { const t = move(s); return flip ? ((t & 7) << 3) | (t >> 3) : t; };
  const placed = men.map(turn);
  if (pieces[0] === pieces[1] && placed[0] > placed[1]) placed.reverse();   // одинаковые фигуры равноценны
  return [turn(whiteKing), ...placed].reduce((index, s) => index * 64 + s, CORNER.get(turn(blackKing)));
}

const squareOf = (name) => (name.charCodeAt(1) - 49) * 8 + name.charCodeAt(0) - 97;

export class Tables {
  /** parts: { 'qr': байты, 'q': байты, … } — набор и то, что от него может остаться после взятия. */
  constructor(parts) {
    for (const [pieces, bytes] of Object.entries(parts)) {
      if (bytes.length !== TABLE_SIZE(pieces)) throw new Error(`Wrong table size: ${pieces}`);
    }
    this.parts = parts;
  }

  /** Поля королей и фигур и подходящая таблица; null, если оставшимися фигурами мат не ставится. */
  #read(game) {
    const men = [];
    let white, black;
    for (const man of game.board().flat()) {
      if (!man) continue;
      const s = squareOf(man.square);
      if (man.type !== 'k') men.push([man.type, s]);
      else if (man.color === 'w') white = s;
      else black = s;
    }
    for (const [pieces, bytes] of Object.entries(this.parts)) {
      if ([...pieces].sort().join() !== men.map((m) => m[0]).sort().join()) continue;
      men.sort((a, b) => pieces.indexOf(a[0]) - pieces.indexOf(b[0]));
      return { white, black, men: men.map((m) => m[1]), pieces, bytes };
    }
    return null;
  }

  /** Ходы белых, после которых мат неизбежен: [{ move, mate }], короткие сверху. */
  winningMoves(game) {
    const at = this.#read(game);
    if (!at) return [];
    return game.moves({ verbose: true }).map((m) => {
      const from = squareOf(m.from);
      const to = squareOf(m.to);
      const white = at.white === from ? to : at.white;
      const men = at.men.map((s) => (s === from ? to : s));
      return { move: m.from + m.to, mate: at.bytes[tableIndex(at.black, white, men, at.pieces)] };
    }).filter((x) => x.mate).sort((a, b) => a.mate - b.mate);
  }

  /** Ответ чёрного короля: взять фигуру, если можно спастись, иначе тянуть как можно дольше. */
  bestDefence(game, random = Math.random) {
    const replies = game.moves({ verbose: true }).map((m) => {
      const next = new Chess(m.after);
      return { move: m.from + m.to, mate: this.winningMoves(next)[0]?.mate ?? Infinity };
    });
    const longest = Math.max(...replies.map((r) => r.mate));
    const best = replies.filter((r) => r.mate === longest);
    return best[Math.floor(random() * best.length)].move;
  }
}

/** Подсказка: кратчайший ход, после которого партия не закончится ничьей из-за повторения. */
export function hintMove(table, game) {
  const moves = table.winningMoves(game);
  const safe = moves.find(({ move }) => {
    game.move({ from: move.slice(0, 2), to: move.slice(2, 4) });
    const draw = game.isThreefoldRepetition() || game.isDrawByFiftyMoves();
    const over = draw && !game.isCheckmate();
    game.undo();
    return !over;
  });
  return (safe ?? moves[0])?.move ?? null;
}

/** Какие таблицы нужны набору: он сам и одна тяжёлая фигура, если вторую взяли. */
export const partsOf = (pieces) => [...new Set([pieces, ...[...pieces].filter((x) => 'qr'.includes(x))])];
export const tableFile = (pieces) => `data/endings/${pieces.toUpperCase()}.gz`;

const loaded = new Map();

/** Загружает файл один раз. При неудаче следующая попытка начнётся заново. */
function load(pieces) {
  if (!loaded.has(pieces)) {
    const job = (async () => {
      const response = await fetch(tableFile(pieces));
      if (!response.ok) throw new Error(`${tableFile(pieces)}: ${response.status}`);
      const unpacked = response.body.pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(unpacked).arrayBuffer());
    })();
    job.catch(() => loaded.delete(pieces));
    loaded.set(pieces, job);
  }
  return loaded.get(pieces);
}

export async function loadTables(set) {
  const parts = partsOf(set.pieces);
  const bytes = await Promise.all(parts.map(load));
  return new Tables(Object.fromEntries(parts.map((pieces, i) => [pieces, bytes[i]])));
}
