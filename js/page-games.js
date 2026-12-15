// Страница «Мои партии»: найти пропущенные маты и решить их.
import { createBoard, createReview } from './board.js';
import { startEngine } from './engine.js';
import { fetchGames, findMissedMates, judgeMove, parsePgn, sidesOf } from './mygames.js';
import { Line, ruSan, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, outLink, plural, say, wait } from './ui.js';

let games;                 // раздел games из прогресса
let enginePromise = null;
let cancelled = false;

const getEngine = () => {
  enginePromise ??= startEngine().catch((error) => { enginePromise = null; throw error; });
  return enginePromise;
};
async function update(change) {
  const { progress, saved } = await store.updateProgress((p) => {
    const next = structuredClone(p);
    change(next.games);
    return next;
  });
  games = progress.games;
  if (!saved) tell('Браузер не даёт сохранить прогресс.', 'bad');
}

/* ---------- поиск ---------- */

function tell(text, tone = '') {
  $('list-message').textContent = text;
  $('list-message').className = tone ? `message ${tone}` : '';
}

async function scan(event) {
  event.preventDefault();
  const nick = $('nick').value.trim();
  const pgn = $('pgn').value.trim();
  const site = $('site').value;
  if (!nick && !pgn) {
    tell('Напиши свой ник или вставь партии текстом.', 'bad');
    return $('nick').focus();
  }
  cancelled = false;
  $('scan').disabled = true;
  $('progress').hidden = false;
  $('bar').removeAttribute('value');
  await update((g) => { g.nick = nick; g.site = site; });

  let checked = 0;
  let found = 0;
  try {
    tell(pgn ? 'Читаю партии…' : 'Загружаю партии…');
    const all = pgn ? parsePgn(pgn) : await fetchGames(site, nick, +$('limit').value);
    if (!all.length) throw new Error(pgn ? 'Не получилось прочитать партии. Проверь, что это PGN.' : 'У этого игрока нет подходящих партий.');
    const fresh = all.filter((g) => !games.checked[g.id]);
    if (!fresh.length) {
      tell('Все эти партии уже проверены.');
      return;
    }
    const engine = await getEngine();
    for (const [i, game] of fresh.entries()) {
      tell(`Проверяю партию ${i + 1} из ${fresh.length}. Найдено: ${found}`);
      $('bar').value = i / fresh.length;
      const items = await findMissedMates(game, sidesOf(game, nick), engine, () => cancelled);
      if (!items) break;
      await update((g) => {
        g.checked[game.id] = 1;
        const known = new Set(g.items.map((x) => x.id));
        g.items.push(...items.filter((x) => !known.has(x.id)));
      });
      checked++;
      found += items.length;
      renderList();
    }
    if (pgn && !cancelled) $('pgn').value = '';
    const start = cancelled ? 'Остановлено. Проверено' : 'Проверено';
    tell(`${start} ${plural(checked, 'партия', 'партии', 'партий')}. ${found
      ? `Пропущено: ${plural(found, 'мат', 'мата', 'матов')}.`
      : 'Пропущенных матов нет.'}`);
  } catch (error) {
    console.error(error);
    tell(error.message, 'bad');
  } finally {
    $('scan').disabled = false;
    $('progress').hidden = true;
  }
}

const russianDate = (iso) => (iso ? new Date(`${iso}T12:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function ordered() {
  return games.items.toSorted((a, b) => a.solved - b.solved || (b.date > a.date ? 1 : b.date < a.date ? -1 : 0));
}

function renderList() {
  const items = ordered();
  const left = items.filter((x) => !x.solved).length;
  $('found').hidden = !items.length;
  $('found-title').textContent = left ? `Осталось решить: ${left}` : 'Все маты решены';
  $('solve-all').hidden = !left;
  $('items').replaceChildren(...items.map((item) => el('li', {}, el('button', { onclick: () => open(item) },
    el('span', {}, el('strong', { textContent: `Мат в ${item.mate}` }), el('br'),
      el('span', { className: 'muted', textContent: [`${item.white} – ${item.black}`, russianDate(item.date)].filter(Boolean).join(', ') })),
    el('span', { className: 'muted state', textContent: item.solved ? 'Решено' : '' })))));
}

/* ---------- решение ---------- */

let board = null;
let review = null;
let item = null;
let line = null;
let side = 'white';
let phase = 'busy';        // busy | play | done
let left = 0;              // сколько ходов осталось до мата
let hintLevel = 0;
let helped = false;
let run = 0;
const showBoard = () => board.show(line, { side, live: phase === 'play' });

async function open(next) {
  const id = ++run;
  item = next;
  $('list-view').hidden = true;
  $('solve-view').hidden = false;
  scrollTo(0, 0);
  if (!board) {
    board = createBoard(onMove);
    review = createReview(board);
  }
  board.cancelPromotion();
  review.close();
  line = new Line(item.fen, item.prev);
  side = item.fen.split(' ')[1] === 'w' ? 'white' : 'black';
  left = item.mate;
  hintLevel = 0;
  helped = false;
  phase = 'busy';
  $('task-title').textContent = `Мат в ${item.mate}`;
  $('task-side').textContent = `${side === 'white' ? 'Ход белых' : 'Ход чёрных'}. ${item.number}-й ход партии`;
  board.redraw();
  showBoard();
  renderButtons();
  say('');
  try {
    await getEngine();
  } catch (error) {
    console.error(error);
    if (id === run) say('Движок не загрузился. Обнови страницу.', 'bad');
    return;
  }
  if (id !== run) return;
  phase = 'play';
  showBoard();
  renderButtons();
}

function toList() {
  run++;
  board.cancelPromotion();
  review.close();
  $('solve-view').hidden = true;
  $('list-view').hidden = false;
  renderList();
}

function openNext() {
  const next = ordered().find((x) => !x.solved && x.id !== item?.id);
  if (next) open(next);
  else toList();
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  line.play({ from, to, promotion });
  phase = 'busy';
  showBoard();
  renderButtons();
  if (line.game.isCheckmate()) return finish();

  let verdict = { ok: false, slower: false };
  if (!line.game.isGameOver()) {
    say('Проверяю…');
    verdict = await judgeMove(line.game.fen(), left - 1, await getEngine());
    if (id !== run) return;
  } else {
    await wait(400);
    if (id !== run) return;
  }
  if (!verdict.ok) {
    helped = true;
    line.undo();
    phase = 'play';
    showBoard();
    renderButtons();
    return say(verdict.slower
      ? `Мат останется, но не за ${plural(left, 'ход', 'хода', 'ходов')}. Есть быстрее.`
      : 'Так мат упускается. Попробуй ещё раз.', 'bad');
  }
  left--;
  hintLevel = 0;
  line.play(uciParts(verdict.reply));
  phase = 'play';
  showBoard();
  renderButtons();
  say('Верно. Продолжай.', 'good');
}

const bestMove = async () => (await (await getEngine()).analyse(line.game.fen(), { movetime: 1500, mateWithin: left })).best;

async function hint() {
  const id = run;
  helped = true;
  phase = 'busy';
  renderButtons();
  const best = await bestMove();
  if (id !== run) return;
  hintLevel++;
  phase = 'play';
  showBoard();
  renderButtons();
  board.arrow(best.slice(0, 2), hintLevel > 1 ? best.slice(2, 4) : undefined);
  say(hintLevel === 1 ? 'Ходит эта фигура. Ещё одна подсказка покажет куда.' : 'Вот нужный ход.');
}

async function solution() {
  const id = run;
  helped = true;
  board.cancelPromotion();
  phase = 'busy';
  showBoard();
  renderButtons();
  say('Смотри решение.');
  for (let ply = 0; !line.game.isGameOver() && ply < item.mate * 2 + 4; ply++) {
    const [best] = await Promise.all([bestMove(), wait(750)]);
    if (id !== run) return;
    line.play(uciParts(best));
    showBoard();
  }
  finish();
}

async function finish() {
  const id = run;
  phase = 'done';
  showBoard();
  if (!helped) {
    const solvedId = item.id;
    await update((g) => { const x = g.items.find((y) => y.id === solvedId); if (x) x.solved = true; });
    if (id !== run) return;
  }
  renderButtons();
  review.open(line, `В партии было ${item.number}${side === 'white' ? '.' : '…'} ${ruSan(item.played)}. `,
    ...(item.url ? [outLink(item.url, 'Открыть партию')] : []));
  if (helped) say('Мат. Реши ещё раз без ошибок и подсказок, чтобы отметить его решённым.');
  else say('Мат. Теперь не пропустишь.', 'good');
  $('next').focus({ preventScroll: true });
}

function renderButtons() {
  const done = phase === 'done';
  const more = games.items.some((x) => !x.solved && x.id !== item.id);
  $('next').hidden = !done;
  $('next').textContent = more ? 'Следующая' : 'К списку';
  $('to-list').hidden = done && !more;
  $('hint').hidden = $('solution').hidden = done;
  $('hint').disabled = phase !== 'play' || hintLevel >= 2;
  $('solution').disabled = phase !== 'play';
}

/* ---------- запуск ---------- */

async function init() {
  games = (await store.loadProgress()).games;
  $('nick').value = games.nick;
  $('site').value = games.site === 'chesscom' ? 'chesscom' : 'lichess';
  $('load').onsubmit = scan;
  $('cancel').onclick = () => { cancelled = true; tell('Останавливаю…'); };
  $('solve-all').onclick = () => { item = null; openNext(); };
  $('next').onclick = openNext;
  $('to-list').onclick = toList;
  $('hint').onclick = hint;
  $('solution').onclick = solution;
  renderList();
}
init();
