// «Техника»: наборы фигур, случайные выигранные позиции и условия конца игры.
import { Chess } from '../vendor/chess.js';

// limit — за сколько ходов мат ставится из самой трудной позиции при лучшей игре.
export const SETS = [
  {
    id: 'QR', name: 'Ферзь и ладья', pieces: 'qr',
    how: 'Ставь мат «лесенкой»: одна фигура закрывает ряд, другая даёт шах на следующем. Король почти не нужен. Не подставляй ладью под короля соперника.',
  },
  {
    id: 'RR', name: 'Две ладьи', pieces: 'rr',
    how: 'Та же «лесенка»: ладьи по очереди отнимают ряд за рядом. Если король подошёл к ладье, уведи её по тому же ряду на другой край доски.',
  },
  {
    id: 'Q', name: 'Ферзь', pieces: 'q', limit: 10,
    how: 'Ставь ферзя на расстоянии хода коня от короля соперника и повторяй его ходы, пока он не окажется на краю. Потом подведи своего короля. Следи, чтобы у соперника всегда был ход, иначе пат.',
  },
  {
    id: 'R', name: 'Ладья', pieces: 'r', limit: 16,
    how: 'Отрежь короля ладьёй и подведи своего короля. Когда короли встанут друг против друга через одно поле, дай шах сбоку: сопернику придётся отступить к краю. Если сейчас твой ход, а нужен его, сделай ладьёй выжидательный ход.',
  },
  {
    id: 'BB', name: 'Два слона', pieces: 'bb', limit: 19,
    how: 'Слоны рядом закрывают две соседние диагонали, и король не может их перейти. Подводи своего короля и вместе загоняй соперника в угол. Мат ставится в углу.',
  },
  {
    id: 'BN', name: 'Слон и конь', pieces: 'bn', limit: 33,
    how: 'Самый трудный мат. Форсировать его можно только в углу того цвета, по которому ходит слон. Сначала оттесни короля на край, потом веди его вдоль края к нужному углу: конь отнимает поля другого цвета.',
  },
];
export const findSet = (id) => SETS.find((s) => s.id === id) ?? SETS[0];

const squareName = (i) => 'abcdefgh'[i % 8] + (1 + Math.floor(i / 8));
const distance = (a, b) => Math.max(Math.abs((a % 8) - (b % 8)), Math.abs(Math.floor(a / 8) - Math.floor(b / 8)));
const isLight = (i) => (i % 8 + Math.floor(i / 8)) % 2 === 1;

/** Белые начинают и выигрывают: фигуры не под боем, слоны разного цвета, мата в 1 ещё нет. */
export function randomPosition(set, random = Math.random) {
  for (;;) {
    const used = [];
    while (used.length < set.pieces.length + 2) {
      const i = Math.floor(random() * 64);
      if (!used.includes(i)) used.push(i);
    }
    const [black, ...white] = used;                  // white[0] — король
    if (white.some((i) => distance(i, black) < 2)) continue;
    if (set.pieces === 'bb' && isLight(white[1]) === isLight(white[2])) continue;

    const game = new Chess();
    game.clear();
    game.put({ type: 'k', color: 'b' }, squareName(black));
    game.put({ type: 'k', color: 'w' }, squareName(white[0]));
    [...set.pieces].forEach((type, i) => game.put({ type, color: 'w' }, squareName(white[i + 1])));
    const placement = game.fen().split(' ')[0];

    if (new Chess(`${placement} b - - 0 1`).inCheck()) continue;
    const start = new Chess(`${placement} w - - 0 1`);
    if (start.moves().some((m) => m.endsWith('#'))) continue;
    return start.fen();
  }
}

/** null — игра продолжается, иначе { won, text }. */
export function outcome(game) {
  if (game.isCheckmate()) return { won: true, text: 'Мат' };
  if (game.isStalemate()) return { won: false, text: 'Пат: у соперника нет ходов, но и шаха нет. Ничья.' };
  if (game.isInsufficientMaterial()) return { won: false, text: 'Фигура потеряна, мат уже не поставить. Ничья.' };
  if (game.isThreefoldRepetition()) return { won: false, text: 'Позиция повторилась три раза. Ничья.' };
  if (game.isDrawByFiftyMoves()) return { won: false, text: '50 ходов без мата. Ничья.' };
  return null;
}

export function recordEnding(progress, id, { won, moves, clean }) {
  const next = structuredClone(progress);
  const r = (next.endings[id] ??= { n: 0, won: 0, best: null });
  r.n++;
  if (won) r.won++;
  if (won && clean) r.best = r.best === null ? moves : Math.min(r.best, moves);
  return next;
}
