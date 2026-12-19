// «Мои партии»: загрузка с Lichess и Chess.com, разбор PGN, поиск пропущенных матов.
import { Chess } from '../vendor/chess.js';
import { evaluate } from './rating.js';

/** До скольких ходов искать пропущенный мат: выбирается на странице. */
export const MATE_LIMITS = [10, 15, 20];
export const readMateLimit = (n) => (MATE_LIMITS.includes(n) ? n : MATE_LIMITS[0]);
/** Меняется, когда поиск становится лучше: старые партии при загрузке проверятся заново. */
export const SCAN_VERSION = 3;
/** Нужно ли проверять партию: её не проверяли этой версией поиска или искали более короткие маты. */
export const needsScan = (checked, limit) => !(checked?.v === SCAN_VERSION && checked.mate >= limit);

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
      white: g.players.white.user?.name ?? 'Computer',
      black: g.players.black.user?.name ?? 'Computer',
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
    white: known(h.White) || 'White',
    black: known(h.Black) || 'Black',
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
    throw new Error('The site is not responding. Check your connection and try again.');
  }
  if (response.status === 404) throw new Error('No such player. Check the username.');
  if (response.status === 429) throw new Error('Too many requests. Wait a minute and try again.');
  if (!response.ok) throw new Error(`The site returned error ${response.status}. Try again later.`);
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
 * Проходит партию и возвращает позиции, где был мат не длиннее limit ходов,
 * а сделанный ход его упустил. Подряд идущие пропуски считаются одним.
 */
export async function findMissedMates(game, sides, engine, isCancelled = () => false, limit = MATE_LIMITS[0]) {
  const movetime = 10 * limit;          // длинный мат движку нужно дольше искать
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
      found = await engine.analyse(fen, { movetime, mateWithin: limit });
      if (!(found.mate > 0 && found.mate <= limit)) found = null;
    }
    const move = board.move(san);
    if (sides.includes(side)) {
      let missed = false;
      if (found && !board.isCheckmate()) {
        const after = board.isGameOver() ? {} : await engine.analyse(board.fen(), { movetime: 600, mateWithin: limit + 3 });
        missed = !(after.mate < 0);
      }
      if (missed && !missing[side]) {
        const solutions = await engine.findMates(fen, { within: limit });
        // Быстрый поиск одного хода иногда видит мат, до которого полный не успел дойти.
        if (!solutions.some((x) => x.mate <= found.mate)) {
          solutions.splice(0, solutions.length, { move: found.best, mate: found.mate },
            ...solutions.filter((x) => x.move !== found.best));
        }
        const played = move.from + move.to + (move.promotion ?? '');
        // Полный поиск мог увидеть, что и сделанный ход вёл к мату: тогда это не пропуск.
        if (solutions.some((x) => x.move === played)) missed = false;
        else {
          items.push({
            id: `${game.id}:${ply}`, fen, mate: solutions[0].mate, solutions, prev, played: san,
            number: Math.floor(ply / 2) + 1, white: game.white, black: game.black, date: game.date, url: game.url,
            solved: false,
          });
        }
      }
      missing[side] = missed;
    }
    prev = [move.from, move.to];
  }
  return items;
}

const plyOf = (item) => Number(item.id.slice(item.id.lastIndexOf(':') + 1));
export const gameOf = (item) => item.id.slice(0, item.id.lastIndexOf(':'));
const sideOf = (item) => item.fen.split(' ')[1];

/**
 * Добавляет найденное к списку. Та же позиция или соседний ход той же партии —
 * это уже известный пропуск: решённые при новой загрузке не появятся снова.
 */
export function mergeItems(known, found) {
  const result = [...known];
  for (const item of found) {
    const old = result.some((x) => x.fen === item.fen) || known.some((x) => gameOf(x) === gameOf(item)
      && sideOf(x) === sideOf(item) && Math.abs(plyOf(x) - plyOf(item)) <= 4);
    if (!old) result.push(item);
  }
  return result;
}

/** За сколько ходов разрешаем поставить мат: есть запас на путь длиннее кратчайшего. */
export const moveLimit = (mate) => Math.max(8, mate + 3);

/**
 * Проверяет ход: подходит любой, после которого мат ставится не дольше чем за left ходов.
 * Возвращает { ok, mate, cp, reply }, остальное — как в evaluate().
 */
export async function judgeMove(fen, left, best, engine) {
  const result = await evaluate(fen, best, engine);
  return { ...result, ok: result.mate !== null && result.mate <= left };
}
