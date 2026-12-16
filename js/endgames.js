// «Техника»: наборы фигур, случайные выигранные позиции и условия конца игры.
import { Chess } from '../vendor/chess.js';

// limit — за сколько ходов мат ставится из самой трудной позиции при лучшей игре.
export const SETS = [
  {
    id: 'QR', name: 'Queen and rook', pieces: 'qr', limit: 6,
    how: 'Climb the ladder: one piece cuts off a rank, the other gives check on the next one. You hardly need your king. Keep the rook away from the enemy king.',
  },
  {
    id: 'RR', name: 'Two rooks', pieces: 'rr', limit: 7,
    how: 'The same ladder: the rooks take turns cutting off rank after rank. If the king attacks a rook, slide it along the same rank to the far side of the board.',
  },
  {
    id: 'Q', name: 'Queen', pieces: 'q', limit: 10,
    how: 'Place the queen a knight’s move away from the enemy king and copy its moves until it reaches the edge. Then bring your own king. Always leave the opponent a legal move, or it is stalemate.',
  },
  {
    id: 'R', name: 'Rook', pieces: 'r', limit: 16,
    how: 'Cut the king off with the rook and bring your own king. When the kings face each other with one square between them, check from the side: the enemy king has to step back towards the edge. If you need it to be the opponent’s turn, make a waiting move with the rook.',
  },
  {
    id: 'BB', name: 'Two bishops', pieces: 'bb', limit: 19,
    how: 'Side by side, the bishops cover two neighbouring diagonals that the king cannot cross. Bring your king and drive the opponent into a corner together. The mate happens in the corner.',
  },
  {
    id: 'BN', name: 'Bishop and knight', pieces: 'bn', limit: 33,
    how: 'The hardest mate. You can only force it in a corner of the bishop’s colour. First push the king to the edge, then walk it along the edge to the right corner: the knight takes away the squares of the other colour.',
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
  if (game.isCheckmate()) return { won: true, text: 'Checkmate' };
  if (game.isStalemate()) return { won: false, text: 'Stalemate: the opponent has no moves but is not in check. Draw.' };
  if (game.isInsufficientMaterial()) return { won: false, text: 'You lost a piece, so mate is no longer possible. Draw.' };
  if (game.isThreefoldRepetition()) return { won: false, text: 'The same position came up three times. Draw.' };
  if (game.isDrawByFiftyMoves()) return { won: false, text: '50 moves without mate. Draw.' };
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
