// «Мои партии»: загрузка с Lichess и Chess.com, разбор PGN, поиск пропущенных матов.
import { Chess } from '../vendor/chess.js';

export const MAX_MATE = 5;

/* ---------- чтение партий ----------
   Партия: { id, url, date: 'ГГГГ-ММ-ДД', white, black, moves: [san] } */

function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const httpsOnly = (url) => (/^https:\/\//.test(url ?? '') ? url : '');

export function parseLichess(text) {
  return text.split('\n').filter(Boolean).map((row) => JSON.parse(row))
    .filter((g) => g.variant === 'standard' && g.moves)
    .map((g) => ({
      id: `lichess:${g.id}`,
      url: `https://lichess.org/${g.id}`,
      date: new Date(g.createdAt).toISOString().slice(0, 10),
      white: g.players.white.user?.name ?? 'Компьютер',
      black: g.players.black.user?.name ?? 'Компьютер',
      moves: g.moves.split(' '),
    }));
}

/** Одна партия в PGN или null, если её не разобрать или она началась не с начальной позиции. */
function readPgn(pgn, id, url) {
  const game = new Chess();
  try { game.loadPgn(pgn); } catch { return null; }
  const moves = game.history();
  const h = game.getHeaders();
  if (!moves.length || h.FEN) return null;
  const known = (x) => (x && x !== '?' ? x : '');
  return {
    id: id ?? `pgn:${hash(`${h.White}|${h.Black}|${h.Date}|${moves.join(' ')}`)}`,
    url: httpsOnly(url ?? h.Link ?? h.Site),
    date: /^\d{4}\.\d\d\.\d\d$/.test(h.Date ?? '') ? h.Date.replaceAll('.', '-') : '',
    white: known(h.White) || 'Белые',
    black: known(h.Black) || 'Чёрные',
    moves,
  };
}

export function parseChesscom(data) {
  return data.games.filter((g) => g.rules === 'chess' && g.pgn)
    .map((g) => readPgn(g.pgn, `chesscom:${g.uuid ?? g.url}`, g.url)).filter(Boolean);
}

export function parsePgn(text) {
  return text.replace(/\r\n/g, '\n').split(/\n(?=\[Event )/).map((s) => s.trim()).filter(Boolean)
    .map((pgn) => readPgn(pgn)).filter(Boolean);
}

/* ---------- загрузка ---------- */

async function get(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error('Сайт не отвечает. Проверь интернет и попробуй ещё раз.');
  }
  if (response.status === 404) throw new Error('Такого игрока нет. Проверь ник.');
  if (response.status === 429) throw new Error('Слишком много запросов. Подожди минуту и повтори.');
  if (!response.ok) throw new Error(`Сайт вернул ошибку ${response.status}. Попробуй позже.`);
  return response;
}

export async function fetchGames(site, nick, count) {
  const user = encodeURIComponent(nick.toLowerCase());
  if (site === 'lichess') {
    const url = `https://lichess.org/api/games/user/${user}?max=${count}&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`;
    const response = await get(url, { headers: { Accept: 'application/x-ndjson' } });
    return parseLichess(await response.text());
  }
  const { archives } = await (await get(`https://api.chess.com/pub/player/${user}/games/archives`)).json();
  const games = [];
  for (const url of archives.reverse().slice(0, 12)) {        // не дальше года
    if (!url.startsWith('https://api.chess.com/')) continue;
    games.push(...parseChesscom(await (await get(url)).json()).reverse());
    if (games.length >= count) break;
  }
  return games.slice(0, count);
}

/* ---------- поиск пропущенных матов ---------- */

/** За кого искать: за владельца ника, а если его в партии нет — за обе стороны. */
export function sidesOf(game, nick) {
  const me = nick.trim().toLowerCase();
  if (me && game.white.toLowerCase() === me) return ['w'];
  if (me && game.black.toLowerCase() === me) return ['b'];
  return ['w', 'b'];
}

/**
 * Проходит партию и возвращает позиции, где был мат не длиннее MAX_MATE,
 * а сделанный ход его упустил. Подряд идущие пропуски считаются одним.
 */
export async function findMissedMates(game, sides, engine, isCancelled = () => false) {
  const board = new Chess();
  const items = [];
  const missing = { w: false, b: false };
  let prev = null;

  for (const [ply, san] of game.moves.entries()) {
    if (isCancelled()) return null;
    const side = board.turn();
    const fen = board.fen();
    let found = null;
    if (sides.includes(side) && ply >= 4) {
      found = await engine.analyse(fen, { movetime: 100, mateWithin: MAX_MATE });
      if (!(found.mate > 0 && found.mate <= MAX_MATE)) found = null;
    }
    const move = board.move(san);
    if (sides.includes(side)) {
      let missed = false;
      if (found && !board.isCheckmate()) {
        const after = board.isGameOver() ? {} : await engine.analyse(board.fen(), { movetime: 600, mateWithin: MAX_MATE + 3 });
        missed = !(after.mate < 0);
      }
      if (missed && !missing[side]) {
        const exact = await engine.analyse(fen, { movetime: 800, mateWithin: 1 });
        const mate = exact.mate > 0 ? Math.min(exact.mate, found.mate) : found.mate;
        items.push({
          id: `${game.id}:${ply}`, fen, mate, prev, played: san, number: Math.floor(ply / 2) + 1,
          white: game.white, black: game.black, date: game.date, url: game.url, solved: false,
        });
      }
      missing[side] = missed;
    }
    prev = [move.from, move.to];
  }
  return items;
}

/**
 * Проверяет ход в своей позиции: после него мат должен остаться не длиннее left ходов.
 * Возвращает { ok, slower, reply }, где reply — лучший ответ соперника.
 */
export async function judgeMove(fen, left, engine) {
  if (left < 1) return { ok: false, slower: false };
  const r = await engine.analyse(fen, { movetime: 1500, mateWithin: left });
  const mated = r.mate < 0;
  return { ok: mated && -r.mate <= left, slower: mated && -r.mate > left, reply: r.best };
}
