// Соперник в Endgames. Знает точные таблицы, помнит твои прошлые партии и подстраивается под твои ошибки.
import { Chess } from '../vendor/chess.js';

const DRAW = 50;          // цена ничьей в «ходах до мата»: бот ценит её выше любого сопротивления
const SLACK = 2;          // ради ловушки бот готов отдать не больше стольких ходов
const PRIOR = 4;          // сколько ходов «средней» игры бот предполагает, пока тебя не узнал
const FADE = 0.98;        // с каждым твоим ходом старое забывается: через 35 ходов весит вдвое меньше
const KEEP = 30;          // сколько трудных позиций помнить для каждого набора
const REVISIT = 0.35;     // как часто начинать с трудной для тебя позиции
const CARELESS = [0.6, 0.4, 0.2, 0];   // доля случайных ответов на каждом уровне

export const TOP_LEVEL = CARELESS.length - 1;
const KINDS = ['stalemate', 'hang', 'other'];

/* ---------- память ----------
   Своя для каждого набора фигур. n — сколько ходов помнит, lost — сколько ходов на них потеряно,
   stalemate, hang, other — упущенные победы по видам, hard — трудные позиции, level — сила бота. */

export const blankMemory = () => ({ n: 0, lost: 0, stalemate: 0, hang: 0, other: 0, hard: [], level: TOP_LEVEL });

/** Память из сохранённого прогресса. Испорченная заменяется пустой. */
export function readMemory(data) {
  const ok = data !== null && typeof data === 'object'
    && ['n', 'lost', ...KINDS].every((k) => Number.isFinite(data[k]) && data[k] >= 0)
    && Number.isInteger(data.level) && data.level >= 0 && data.level <= TOP_LEVEL
    && Array.isArray(data.hard)
    && data.hard.every((h) => typeof h?.at === 'string' && Number.isFinite(h.times));
  return ok ? data : blankMemory();
}

/** Восемь поворотов и отражений расстановки: для голых королей с фигурами это одна и та же позиция. */
export function mirrors(placement) {
  let rows = placement.split('/').map((row) => [...row.replace(/\d/g, (d) => ' '.repeat(d))]);
  const result = [];
  for (let i = 0; i < 8; i++) {
    result.push(rows.map((row) => row.join('').replace(/ +/g, (gap) => gap.length)).join('/'));
    rows = i % 2 ? [...rows].reverse() : rows.map((_, r) => rows.map((row) => row[r]));
  }
  return result;
}
const shapeOf = (fen) => mirrors(fen.split(' ')[0]).sort()[0];

/** Учит память на твоём ходе из позиции fen: lost — на сколько он хуже лучшего, kind — вид упущенной победы. */
export function learn(memory, fen, { lost = 0, kind = null }) {
  const next = structuredClone(memory);
  for (const k of ['n', 'lost', ...KINDS]) next[k] *= FADE;
  next.n++;
  next.lost += Math.min(lost, 6);
  if (kind) next[kind]++;

  const at = shapeOf(fen);
  const known = next.hard.find((h) => h.at === at);
  if (lost > 1 || kind) {
    next.hard = [...next.hard.filter((h) => h !== known), { at, times: (known?.times ?? 0) + 1 }].slice(-KEEP);
  } else if (known) {
    next.hard = next.hard.filter((h) => h !== known);        // теперь получилось
  }
  return next;
}

/** Меняет силу бота после партии: чистая победа — сильнее, ничья — слабее. */
export function adjustLevel(memory, { won, helped, lost, moves }) {
  let { level } = memory;
  if (!won) level--;
  else if (!helped && lost <= moves) level++;
  return { ...memory, level: Math.min(TOP_LEVEL, Math.max(0, level)) };
}

/** Позиция, с которой начать, или null, если подойдёт случайная. */
export function revisit(memory, random = Math.random) {
  if (!memory.hard.length || random() >= REVISIT) return null;
  const { at } = memory.hard[Math.floor(random() * memory.hard.length)];
  return `${mirrors(at)[Math.floor(random() * 8)]} w - - 0 1`;
}

/** Что бот заметил чаще всего: 'stalemate', 'hang', 'slow' или null. */
export function habit(memory) {
  const worst = ['stalemate', 'hang'].sort((a, b) => memory[b] - memory[a])[0];
  if (memory[worst] >= 0.7) return worst;
  return memory.n >= 8 && memory.lost / memory.n > 1 ? 'slow' : null;
}

/* ---------- игра ---------- */

const keyOf = (fen) => fen.split(' ', 2).join(' ');

/** Чем плох ход, упустивший победу. */
export function blunderKind(game) {
  if (game.isStalemate()) return 'stalemate';
  return game.moves({ verbose: true }).some((m) => m.captured) ? 'hang' : 'other';
}

export class Bot {
  constructor(tables, memory = blankMemory()) {
    this.tables = tables;
    this.memory = memory;
    this.moves = [];                    // твои ходы в этой партии, в том числе возвращённые
  }

  get level() { return this.memory.level; }

  remember(fen, { lost = 0, kind = null }) {
    this.moves.push({ lost, kind });
    this.memory = learn(this.memory, fen, { lost, kind });
  }

  /** Насколько ты неточен: 0 — играешь идеально, больше — чаще теряешь ходы. */
  get looseness() { return (PRIOR + this.memory.lost) / (PRIOR + this.memory.n); }

  #blunderWeight(kind) { return 0.02 * this.looseness * (1 + 4 * this.memory[kind]); }

  /** Чего ждать от позиции с твоим ходом: средний результат, если играешь как до сих пор. */
  #expect(game, seen) {
    const winning = new Map(this.tables.winningMoves(game).map((m) => [m.move, m.mate]));
    const best = Math.min(...winning.values());
    let sum = 0;
    let total = 0;
    for (const m of game.moves({ verbose: true })) {
      const mate = winning.get(m.from + m.to);
      let weight, value;
      if (mate) {
        weight = Math.exp(-(mate - best) / Math.max(0.15, this.looseness));
        // Третье повторение — ничья, даже если ход сам по себе хороший.
        value = (seen.get(keyOf(m.after)) ?? 0) >= 2 ? DRAW : mate;
      } else {
        weight = this.#blunderWeight(blunderKind(new Chess(m.after)));
        value = DRAW;
      }
      sum += weight * value;
      total += weight;
    }
    return sum / total;
  }

  /**
   * Выбирает ответ. history — позиции партии из Line.
   * Возвращает { move, options }: options — между сколькими ходами бот реально выбирал.
   */
  choose(game, history, random = Math.random) {
    const seen = new Map();
    for (const h of history) seen.set(keyOf(h.fen), (seen.get(keyOf(h.fen)) ?? 0) + 1);

    const replies = game.moves({ verbose: true }).map((m) => {
      const next = new Chess(m.after);
      const times = seen.get(keyOf(m.after)) ?? 0;
      const mate = times >= 2 ? Infinity : this.tables.winningMoves(next)[0]?.mate ?? Infinity;
      return { move: m.from + m.to, after: m.after, next, times, mate, takes: !!m.captured };
    });
    const any = (list) => list[Math.floor(random() * list.length)].move;

    // Ничью бот берёт на любом уровне: иначе ты не заметишь своей ошибки.
    const escapes = replies.filter((r) => r.mate === Infinity);
    if (escapes.length) {
      const captures = escapes.filter((r) => r.takes);
      return { move: any(captures.length ? captures : escapes), options: 1 };
    }
    if (random() < CARELESS[this.level]) return { move: any(replies), options: replies.length };

    const longest = Math.max(...replies.map((r) => r.mate));
    const hard = new Map(this.memory.hard.map((h) => [h.at, h.times]));
    const candidates = replies.filter((r) => r.mate >= longest - SLACK).map((r) => ({
      move: r.move,
      score: this.#expect(r.next, seen)
        + r.times                                             // повторение приближает ничью
        + Math.min(2, hard.get(shapeOf(r.after)) ?? 0),       // здесь ты уже ошибался
    }));
    const top = Math.max(...candidates.map((c) => c.score));
    return { move: any(candidates.filter((c) => c.score >= top - 0.1)), options: candidates.length };
  }

  /** Итог партии: сколько ходов было лучшими и сколько потеряно. */
  summary() {
    const own = this.moves;
    return {
      total: own.length,
      best: own.filter((m) => !m.lost && !m.kind).length,
      lost: own.reduce((sum, m) => sum + m.lost, 0),
      blunders: own.filter((m) => m.kind).length,
    };
  }
}
