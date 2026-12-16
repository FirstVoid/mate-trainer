// Оценка хода: brilliant, best, blunder и остальные.
// Мерка одна: на сколько ходов мат стал дальше, а если он пропал, что осталось от преимущества.
import { Chess } from '../vendor/chess.js';
import { uciParts } from './core.js';

export const RATINGS = {
  brilliant: { name: 'Brilliant', mark: '!!', color: '#1f8580' },
  great: { name: 'Great', mark: '!', color: '#4b6fa5' },
  best: { name: 'Best', mark: '★', color: '#2f7a4f' },
  excellent: { name: 'Excellent', mark: '✓', color: '#55863f' },
  good: { name: 'Good', mark: '●', color: '#71805f' },
  inaccuracy: { name: 'Inaccuracy', mark: '?!', color: '#9c7110' },
  mistake: { name: 'Mistake', mark: '?', color: '#bd6123' },
  miss: { name: 'Miss', mark: '×', color: '#b0483d' },
  blunder: { name: 'Blunder', mark: '??', color: '#a8321c' },
};

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Жертва: сходившую фигуру можно взять, и после размена не хватает хотя бы двух пешек. */
export function isSacrifice(fen, uci) {
  const game = new Chess(fen);
  const mine = game.move(uciParts(uci));
  if (mine.piece === 'k') return false;
  const losses = game.moves({ verbose: true }).filter((m) => m.to === mine.to).map((reply) => {
    game.move(reply);
    const recapture = game.moves({ verbose: true }).some((m) => m.to === mine.to);
    game.undo();
    return VALUE[mine.piece] - (recapture ? VALUE[reply.piece] : 0);
  });
  return Math.max(0, ...losses) - (VALUE[mine.captured] ?? 0) >= 2;
}

/** Тихий ход: без шаха, взятия и превращения. Такие ходы к мату заметить труднее всего. */
export function isQuiet(fen, uci) {
  const move = new Chess(fen).move(uciParts(uci));
  return !move.captured && !move.promotion && !/[+#]/.test(move.san);
}

/** Ход, после которого мат остался. lost — на сколько ходов он дольше кратчайшего. */
export function rateMate(lost, { fen, move, sacrifice = true, quiet = true } = {}) {
  if (lost > 3) return 'inaccuracy';
  if (lost > 1) return 'good';
  if (lost > 0) return 'excellent';
  if (sacrifice && isSacrifice(fen, move)) return 'brilliant';
  return quiet && isQuiet(fen, move) ? 'great' : 'best';
}

/** Ход, после которого мата нет. cp — преимущество в сотых пешки; null, если игра закончилась вничью. */
export function rateNoMate(cp) {
  if (cp === null || cp < 100) return 'blunder';
  return cp < 300 ? 'mistake' : 'miss';
}

/** Что изменил ход, который не подошёл. */
export const NO_MATE_TEXT = {
  miss: 'Still winning, but the mate is gone.',
  mistake: 'The mate and most of your edge are gone.',
  blunder: 'The mate and the win are gone.',
};

/**
 * Позиция после твоего хода: { mate, cp, reply }.
 * mate — за сколько ходов ещё ставится мат (null — мата нет), cp — преимущество, если мата нет.
 * best — сколько ходов осталось бы после лучшего хода: найдя такой мат, движок дальше не ищет.
 */
export async function evaluate(fen, best, engine, { movetime = 2000, minTime = 200 } = {}) {
  const r = await engine.analyse(fen, { movetime, mateWithin: Math.max(best, 1), minTime });
  if (r.mate < 0) return { mate: -r.mate, cp: null, reply: r.best };
  return { mate: null, cp: r.mate > 0 ? -10000 : -(r.cp ?? 0), reply: r.best };
}
