// Чистая логика: подбор задач, проверка ходов, повторение, статистика.
// Не трогает ни страницу, ни хранилище, поэтому легко тестируется.
import { Chess } from '../vendor/chess.js';
import { readMemory } from './bot.js';
import { PATTERNS } from './patterns.js';

export const RATING_MIN = 300;
export const RATING_MAX = 3000;
export const REPEAT_DAYS = [1, 3, 7];
export const WEAK = -2;   // вместо типа мата: подбирать те, где больше ошибок

export const DEFAULT_SETTINGS = {
  mates: [1, 2],
  rMin: 800,
  rMax: 1600,
  pattern: -1,        // -1 — любой, WEAK — слабые места
  pool: 'new',        // new | all | seen
  hideLength: false,
  repeat: true,
  timer: 0,           // секунд на задачу, 0 — без лимита
};

export const emptyProgress = () => ({
  version: 1, seen: {}, due: {}, days: {}, byMate: {}, byPattern: {},
  endings: {},                                        // «Техника»: { набор: {n, won, best} }
  bot: {},                                            // что бот в Endgames о тебе помнит: { набор: память }
  games: { site: 'chesscom', nick: '', checked: {}, items: [] },   // «Мои партии»
});

/* ---------- задачи ---------- */

export function parseChunk(text, mate, band) {
  return text.split('\n').filter(Boolean).map((row) => {
    const [id, fen, moves, rating, patterns] = row.split('|');
    return {
      id, fen: `${fen} 0 1`, moves: moves.split(' '), rating: +rating,
      patterns: patterns ? patterns.split(' ').map(Number) : [], mate, band,
    };
  });
}

const chunkKey = (c) => `${c.mate}-${c.band}`;

const chunkFits = (c, s) => s.mates.includes(c.mate) && c.band >= s.rMin && c.band < s.rMax;

const patternFits = (patterns, s) => {
  if (s.pattern === WEAK) return patterns.length > 0;
  return s.pattern < 0 || patterns.includes(s.pattern);
};

const chunkTotal = (c, s) => {
  if (s.pattern === WEAK) return c.named;
  return s.pattern < 0 ? c.count : (c.patterns[s.pattern] ?? 0);
};

/** Оценка доли ошибок для типа мата; без данных — половина. */
export function weakness(progress, pattern) {
  const r = progress.byPattern[pattern] ?? { n: 0, clean: 0 };
  return (r.n - r.clean + 1) / (r.n + 2);
}

/** «Слабые места»: выбирает конкретный тип мата, слабые чаще. */
export function resolvePattern(index, settings, progress, random = Math.random) {
  if (settings.pattern !== WEAK) return settings;
  const options = PATTERNS.map((_, pattern) => ({ ...settings, pattern }))
    .filter((s) => availability(index, s, progress).length)
    .map((s) => ({ s, weight: weakness(progress, s.pattern) ** 2 }));
  let x = random() * options.reduce((sum, o) => sum + o.weight, 0);
  for (const o of options) {
    x -= o.weight;
    if (x < 0) return o.s;
  }
  return options.at(-1)?.s ?? settings;
}

/** Сколько подходящих задач в каждом файле: [{mate, band, n}] */
export function availability(index, settings, progress) {
  const seen = new Map();
  for (const r of Object.values(progress.seen)) {
    if (!patternFits(r.p, settings)) continue;
    const key = `${r.m}-${r.b}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return index.chunks.filter((c) => chunkFits(c, settings)).map((c) => {
    const total = chunkTotal(c, settings);
    const done = Math.min(total, seen.get(chunkKey(c)) ?? 0);
    const n = settings.pool === 'new' ? total - done : settings.pool === 'seen' ? done : total;
    return { mate: c.mate, band: c.band, n };
  }).filter((c) => c.n > 0);
}

/** Сначала поровну выбираем длину мата, потом файл по числу задач в нём. */
export function pickChunk(available, random = Math.random) {
  const lengths = [...new Set(available.map((c) => c.mate))];
  if (!lengths.length) return null;
  const mate = lengths[Math.floor(random() * lengths.length)];
  const list = available.filter((c) => c.mate === mate);
  let x = random() * list.reduce((s, c) => s + c.n, 0);
  for (const c of list) {
    x -= c.n;
    if (x < 0) return c;
  }
  return list.at(-1);
}

/** avoid — только что показанные задачи: избегаем, если есть другие. */
export function pickPuzzle(puzzles, settings, progress, avoid = new Set(), random = Math.random) {
  const fits = puzzles.filter((p) => {
    if (!patternFits(p.patterns, settings)) return false;
    const seen = p.id in progress.seen;
    return settings.pool === 'all' || (settings.pool === 'seen') === seen;
  });
  const fresh = fits.filter((p) => !avoid.has(p.id));
  const list = fresh.length ? fresh : fits;
  return list.length ? list[Math.floor(random() * list.length)] : null;
}

/* ---------- дни и повторение ---------- */

export function dayKey(date = new Date(), shift = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function dueList(progress, now = new Date(), skip = new Set()) {
  const today = dayKey(now);
  return Object.values(progress.due)
    .filter((d) => d.on <= today && !skip.has(d.puzzle.id))
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
}

/** Записывает итог попытки. clean — решено с первого раза и без подсказок. */
export function recordResult(progress, puzzle, { clean, ms, now = new Date() }) {
  const next = structuredClone(progress);
  next.seen[puzzle.id] = { m: puzzle.mate, b: puzzle.band, p: puzzle.patterns };

  const entry = next.due[puzzle.id];
  if (!clean) {
    next.due[puzzle.id] = { step: 0, on: dayKey(now, REPEAT_DAYS[0]), puzzle };
  } else if (entry && entry.on <= dayKey(now)) {
    const step = entry.step + 1;
    if (step >= REPEAT_DAYS.length) delete next.due[puzzle.id];
    else next.due[puzzle.id] = { ...entry, step, on: dayKey(now, REPEAT_DAYS[step]) };
  }

  const bump = (box, key) => {
    const r = (box[key] ??= { n: 0, clean: 0, ms: 0 });
    r.n++;
    if (clean) { r.clean++; r.ms += Math.round(ms); }
  };
  bump(next.days, dayKey(now));
  bump(next.byMate, puzzle.mate);
  for (const i of puzzle.patterns) bump(next.byPattern, i);
  return next;
}

/** Считает неверный ход. Итог задачи записывает recordResult, а ошибок в ней может быть много. */
export function recordMistake(progress, puzzle) {
  const next = structuredClone(progress);
  const bump = (box, key) => {
    const r = (box[key] ??= { n: 0, clean: 0, ms: 0 });
    r.mistakes = (r.mistakes ?? 0) + 1;                // в старом прогрессе этого поля нет
  };
  bump(next.byMate, puzzle.mate);
  for (const i of puzzle.patterns) bump(next.byPattern, i);
  return next;
}

/** Дней подряд с решёнными задачами. Сегодняшний пустой день серию не рвёт. */
export function streak(progress, now = new Date()) {
  let shift = progress.days[dayKey(now)] ? 0 : -1;
  let n = 0;
  while (progress.days[dayKey(now, shift)]) { n++; shift--; }
  return n;
}

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

const readBot = (bot) => Object.fromEntries(Object.entries(bot).map(([set, memory]) => [set, readMemory(memory)]));

/** Проверяет сохранённый или загруженный из файла прогресс. Вернёт null, если это не он. */
export function readProgress(data) {
  if (!isObject(data) || data.version !== 1) return null;
  const blank = emptyProgress();
  const { seen, due, days, byMate, byPattern = {}, endings = {}, bot = {}, games = blank.games } = data;
  if (![seen, due, days, byMate, byPattern, endings, bot, games].every(isObject)) return null;
  const okSeen = Object.values(seen).every((r) => isObject(r) && Array.isArray(r.p));
  const okDue = Object.values(due).every((d) => isObject(d) && typeof d.on === 'string'
    && Number.isInteger(d.step) && isObject(d.puzzle) && Array.isArray(d.puzzle.moves)
    && typeof d.puzzle.fen === 'string' && Array.isArray(d.puzzle.patterns));
  const okCounts = [days, byMate, byPattern].every((box) => Object.values(box)
    .every((r) => isObject(r) && [r.n, r.clean, r.ms, r.mistakes ?? 0].every(Number.isFinite)));
  const okEndings = Object.values(endings).every((r) => isObject(r)
    && Number.isFinite(r.n) && Number.isFinite(r.won) && (r.best === null || Number.isFinite(r.best)));
  const okGames = typeof games.nick === 'string' && isObject(games.checked) && Array.isArray(games.items)
    && games.items.every((x) => isObject(x) && typeof x.id === 'string' && typeof x.fen === 'string' && Number.isInteger(x.mate));
  return okSeen && okDue && okCounts && okEndings && okGames
    ? { version: 1, seen, due, days, byMate, byPattern, endings, bot: readBot(bot), games } : null;
}

export function readSettings(data) {
  const s = { ...DEFAULT_SETTINGS, ...(isObject(data) ? data : {}) };
  const mates = Array.isArray(s.mates) ? s.mates.filter((m) => [1, 2, 3, 4, 5].includes(m)) : [];
  s.mates = mates.length ? mates : DEFAULT_SETTINGS.mates;
  if (!(Number.isFinite(s.rMin) && Number.isFinite(s.rMax) && s.rMin < s.rMax)) {
    s.rMin = DEFAULT_SETTINGS.rMin;
    s.rMax = DEFAULT_SETTINGS.rMax;
  }
  if (!Number.isInteger(s.pattern)) s.pattern = -1;
  if (!['new', 'all', 'seen'].includes(s.pool)) s.pool = 'new';
  if (!Number.isFinite(s.timer) || s.timer < 0) s.timer = 0;
  return s;
}

/* ---------- позиция с историей ходов ---------- */

export const uciParts = (m) => ({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });

export class Line {
  constructor(fen, lastMove = null) {
    this.game = new Chess(fen);
    this.history = [{ fen: this.game.fen(), move: lastMove, san: '', check: this.game.inCheck() }];
  }

  get last() { return this.history.length - 1; }

  /** Оценка последнего хода: её показывают доска и список ходов. */
  rate(rating) { this.history.at(-1).rating = rating; }

  play(parts) {
    const move = this.game.move(parts);
    this.history.push({
      fen: this.game.fen(), move: [move.from, move.to], san: move.san, check: this.game.inCheck(),
    });
    return move;
  }

  undo() {
    this.game.undo();
    this.history.pop();
  }
}

/** Задача из базы: у неё один известный вариант решения. */
export class Attempt extends Line {
  constructor(puzzle) {
    super(puzzle.fen);
    this.puzzle = puzzle;
    this.step = 0;
    this.solver = this.game.turn() === 'w' ? 'black' : 'white';
  }

  get finished() { return this.game.isCheckmate(); }
  get length() { return this.puzzle.moves.length / 2; }
  get expected() { return this.puzzle.moves[this.step]; }
  /** За сколько ходов решающего ставится мат из текущей позиции. */
  get left() { return Math.ceil((this.puzzle.moves.length - this.step) / 2); }

  play(parts) {
    const move = super.play(parts);
    this.step++;
    return move;
  }

  /** Следующий ход из решения: ответ соперника или показ решения. */
  playNext() { return this.play(uciParts(this.expected)); }

  /** 'mate' — задача решена, 'good' — верный ход, 'wrong' — позиция не меняется. */
  tryMove(from, to, promotion) {
    const probe = new Chess(this.game.fen());
    probe.move({ from, to, promotion });
    const matches = this.expected === from + to + (promotion ?? '');
    if (!probe.isCheckmate() && !matches) return 'wrong';
    this.play({ from, to, promotion });
    return this.finished ? 'mate' : 'good';
  }
}
