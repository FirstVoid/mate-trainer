// Собирает data/ из архива задач Lichess (лицензия CC0).
// Запуск: node tools/build-data.mjs путь/к/lichess_db_puzzle.csv.zst
import { closeSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { Chess } from '../vendor/chess.js';
import { PATTERN_IDS } from '../js/patterns.js';

const src = process.argv[2];
if (!src) {
  console.error('Укажите путь к lichess_db_puzzle.csv.zst');
  process.exit(1);
}
const OUT = new URL('../data/', import.meta.url);
const BAND = 100;          // ширина диапазона рейтинга в одном файле
const PER_CELL = 1000;     // сколько задач брать на «длина мата × диапазон»
const PER_PATTERN = 60;    // из них гарантированно на каждый именной мат
const MIN_POPULARITY = 85;
const MIN_PLAYS = 100;
const MAX_DEVIATION = 100;

const patternIndex = new Map(PATTERN_IDS.map((id, i) => [id, i]));
const cells = new Map();
let total = 0, mates = 0, good = 0;

// Архив сжат pzstd: перед каждым блоком стоит метка (12 байт) с его длиной.
function* readLines(path) {
  const fd = openSync(path);
  const size = fstatSync(fd).size;
  const head = Buffer.alloc(12);
  let rest = Buffer.alloc(0);
  for (let at = 0; at < size;) {
    readSync(fd, head, 0, 12, at);
    if (head.readUInt32LE(0) !== 0x184d2a50 || head.readUInt32LE(4) !== 4) {
      throw new Error(`Неожиданный формат архива на байте ${at}`);
    }
    const frame = Buffer.alloc(head.readUInt32LE(8));
    if (readSync(fd, frame, 0, frame.length, at + 12) !== frame.length) throw new Error('Архив обрезан');
    at += 12 + frame.length;
    const data = Buffer.concat([rest, zstdDecompressSync(frame)]);
    const end = data.lastIndexOf(10) + 1;
    rest = data.subarray(end);
    yield* data.toString('utf8', 0, end).split('\n').filter(Boolean);
  }
  closeSync(fd);
  if (rest.length) yield rest.toString('utf8');
}

for (const line of readLines(src)) {
  total++;
  const c = line.split(',');
  const themes = (c[7] ?? '').split(' ');
  if (!themes.includes('mate')) continue;
  mates++;
  const rating = +c[3];
  if (+c[4] > MAX_DEVIATION || +c[5] < MIN_POPULARITY || +c[6] < MIN_PLAYS) continue;
  good++;
  const length = c[2].split(' ').length / 2;
  const mate = Math.min(length, 5);
  const band = Math.floor(rating / BAND) * BAND;
  const key = `${mate}-${band}`;
  if (!cells.has(key)) cells.set(key, []);
  cells.get(key).push({
    id: c[0], fen: c[1], moves: c[2], rating, plays: +c[6], pop: +c[5],
    patterns: themes.map((t) => patternIndex.get(t)).filter((i) => i !== undefined),
  });
}
console.log({ total, mates, good });
if (!good) throw new Error('В архиве не нашлось подходящих задач');

function isSound(p) {
  try {
    const game = new Chess(p.fen);
    for (const m of p.moves.split(' ')) {
      if (game.isGameOver()) return false;
      game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    }
    return game.isCheckmate();
  } catch {
    return false;
  }
}

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^\d-\d+\.txt$/.test(f)) rmSync(new URL(f, OUT));

const index = { band: BAND, chunks: [] };
let kept = 0, broken = 0;
for (const [key, all] of cells) {
  all.sort((a, b) => b.pop - a.pop || b.plays - a.plays || (a.id < b.id ? -1 : 1));
  const chosen = new Set();
  const take = (p) => {
    if (chosen.has(p) || p.bad) return false;
    if (!isSound(p)) { p.bad = true; broken++; return false; }
    chosen.add(p);
    return true;
  };
  for (let i = 0; i < PATTERN_IDS.length; i++) {
    let n = 0;
    for (const p of all) {
      if (n >= PER_PATTERN) break;
      if (p.patterns.includes(i) && (chosen.has(p) || take(p))) n++;
    }
  }
  for (const p of all) {
    if (chosen.size >= PER_CELL) break;
    take(p);
  }
  if (!chosen.size) continue;
  const [mate, band] = key.split('-').map(Number);
  const patterns = {};
  const rows = [...chosen].map((p) => {
    for (const i of p.patterns) patterns[i] = (patterns[i] ?? 0) + 1;
    const fen = p.fen.split(' ').slice(0, 4).join(' ');
    return [p.id, fen, p.moves, p.rating, p.patterns.join(' ')].join('|');
  });
  writeFileSync(new URL(`${key}.txt`, OUT), rows.join('\n') + '\n');
  const named = [...chosen].filter((p) => p.patterns.length).length;
  index.chunks.push({ mate, band, count: rows.length, named, patterns });
  kept += rows.length;
}
index.chunks.sort((a, b) => a.mate - b.mate || a.band - b.band);
writeFileSync(new URL('index.json', OUT), JSON.stringify(index));
console.log({ kept, broken, files: index.chunks.length });
for (let m = 1; m <= 5; m++) {
  const cs = index.chunks.filter((c) => c.mate === m);
  console.log(m, cs.reduce((s, c) => s + c.count, 0), cs.map((c) => `${c.band}:${c.count}`).join(' '));
}
