// Доска: показывает позицию из Line, принимает ходы, спрашивает о превращении пешки.
import { Chessground } from '../vendor/chessground.js';
import { RATINGS } from './rating.js';
import { $, badge, el } from './ui.js';

const PIECES = { q: ['queen', 'Queen'], n: ['knight', 'Knight'], r: ['rook', 'Rook'], b: ['bishop', 'Bishop'] };

/** Оценка хода в углу клетки. */
function badgeShape(square, rating) {
  const { mark, color } = RATINGS[rating];
  return {
    orig: square,
    customSvg: {
      center: 'orig',
      html: `<circle cx="78" cy="22" r="21" fill="${color}" stroke="#fff" stroke-width="3"/>`
        + `<text x="78" y="23" fill="#fff" font-size="${mark.length > 1 ? 25 : 29}" font-weight="700" text-anchor="middle" dominant-baseline="central">${mark}</text>`,
    },
  };
}

/** onMove(from, to, promotion) вызывается после хода пользователя. */
export function createBoard(onMove) {
  let line = null;
  let side = 'white';
  let closePromotion = () => {};

  const cg = Chessground($('board'), {
    fen: '8/8/8/8/8/8/8/8',
    coordinates: true,
    animation: { duration: 220 },
    premovable: { enabled: false },
    movable: { free: false, color: undefined, events: { after: moved } },
  });

  async function moved(from, to) {
    const current = line;
    const promotes = line.game.moves({ square: from, verbose: true }).some((m) => m.to === to && m.promotion);
    const promotion = promotes ? await askPromotion() : undefined;
    if (line !== current) return;
    if (promotes && !promotion) return show(line, { side, live: true });
    onMove(from, to, promotion);
  }

  function askPromotion() {
    return new Promise((resolve) => {
      const box = $('promotion');
      closePromotion = (value) => {
        box.hidden = true;
        closePromotion = () => {};
        resolve(value);
      };
      box.replaceChildren(...Object.entries(PIECES).map(([key, [role, label]]) => {
        const b = el('button', { innerHTML: `<span class="cg-wrap"><piece class="${role} ${side}"></piece></span>` });
        b.setAttribute('aria-label', label);
        b.onclick = (e) => { e.stopPropagation(); closePromotion(key); };
        return b;
      }));
      box.onclick = () => closePromotion(null);
      box.hidden = false;
      box.firstChild.focus();
    });
  }

  function dests(game) {
    const map = new Map();
    for (const m of game.moves({ verbose: true })) {
      if (!map.has(m.from)) map.set(m.from, []);
      if (!map.get(m.from).includes(m.to)) map.get(m.from).push(m.to);
    }
    return map;
  }

  /** live — можно ходить; at — номер позиции в истории, по умолчанию последняя. */
  function show(next, { side: orientation = side, live = false, at = next.last } = {}) {
    line = next;
    side = orientation;
    const h = line.history[at];
    cg.set({
      fen: h.fen,
      orientation: side,
      turnColor: h.fen.split(' ')[1] === 'w' ? 'white' : 'black',
      lastMove: h.move ?? undefined,
      check: h.check,
      movable: { color: live ? side : undefined, dests: live ? dests(line.game) : new Map() },
    });
    cg.setAutoShapes(h.rating ? [badgeShape(h.move[1], h.rating)] : []);
  }

  function clear() {
    line = null;
    cg.set({ fen: '8/8/8/8/8/8/8/8', lastMove: undefined, check: false, movable: { color: undefined } });
    cg.setAutoShapes([]);
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePromotion(null); });

  return {
    show,
    clear,
    redraw: () => cg.redrawAll(),
    cancelPromotion: () => closePromotion(null),
    badge: (square, rating) => cg.setAutoShapes([badgeShape(square, rating)]),
    arrow: (orig, dest) => cg.setAutoShapes([dest ? { orig, dest, brush: 'green' } : { orig, brush: 'green' }]),
  };
}

/** Список ходов после решения: нажатия, кнопки ‹ › и стрелки на клавиатуре. */
export function createReview(board) {
  let line = null;
  let at = 0;

  function go(i) {
    if (!line || i < 0 || i > line.last) return;
    at = i;
    board.show(line, { at });
    render();
  }
  function render() {
    $('moves').replaceChildren(...line.history.slice(1).map((h, i) => {
      const b = el('button', { onclick: () => go(i + 1) }, h.san, ...(h.rating ? [badge(h.rating)] : []));
      if (h.rating) b.title = RATINGS[h.rating].name;
      if (i + 1 === at) b.setAttribute('aria-current', 'true');
      return el('li', {}, b);
    }));
    $('back').disabled = at === 0;
    $('forward').disabled = at === line.last;
  }

  $('back').onclick = () => go(at - 1);
  $('forward').onclick = () => go(at + 1);
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('select, input, textarea')) return;
    if (e.key === 'ArrowLeft') go(at - 1);
    if (e.key === 'ArrowRight') go(at + 1);
  });

  return {
    open(next, ...about) {
      line = next;
      $('about').replaceChildren(...about);
      $('review').hidden = false;
      go(line.last);
    },
    close() {
      line = null;
      $('review').hidden = true;
    },
  };
}
