// Обёртка над Stockfish (протокол UCI). Запросы выполняются по очереди.

/** Разбирает строку info. Оценка — с точки зрения того, чей ход. */
export function parseInfo(line) {
  const m = /\bscore (cp|mate) (-?\d+)\b(?! (?:lower|upper)bound)/.exec(line);
  return m ? { [m[1]]: Number(m[2]) } : null;
}

/** Строка info при поиске нескольких ходов: { move, mate }, если у хода найден мат. */
export function parseMateLine(line) {
  const { mate } = parseInfo(line) ?? {};
  const move = / pv (\S+)/.exec(line)?.[1];
  return move && mate > 0 ? { move, mate } : null;
}

export class Engine {
  #post;
  #listener = () => {};
  #queue;

  /** post(команда) отправляет строку движку; строки от него передавать в receive(). */
  constructor(post) {
    this.#post = post;
    this.#queue = this.#ask(['uci'], 'uciok').then(() => this.#ask(['setoption name Hash value 16', 'isready'], 'readyok'));
    this.ready = this.#queue;
    this.ready.catch(() => {});
  }

  receive(line) { this.#listener(line); }

  #ask(commands, end) {
    return new Promise((resolve) => {
      this.#listener = (line) => { if (line.startsWith(end)) resolve(line); };
      commands.forEach((c) => this.#post(c));
    });
  }

  /**
   * Возвращает { best: 'e2e4', mate?: число, cp?: число }.
   * mateWithin — остановиться раньше, как только найден мат не длиннее этого числа ходов,
   * но думать не меньше minTime: так и оценка, и ответ соперника точнее.
   */
  analyse(fen, { movetime = 200, mateWithin = 0, minTime = 0 } = {}) {
    const job = () => new Promise((resolve) => {
      const started = Date.now();
      let score = {};
      let stopped = false;
      let timer = 0;
      this.#listener = (line) => {
        if (line.startsWith('info')) {
          score = parseInfo(line) ?? score;
          if (!stopped && score.mate && Math.abs(score.mate) <= mateWithin) {
            stopped = true;
            timer = setTimeout(() => this.#post('stop'), Math.max(0, minTime - (Date.now() - started)));
          }
        } else if (line.startsWith('bestmove')) {
          clearTimeout(timer);
          resolve({ best: line.split(' ')[1], ...score });
        }
      };
      this.#post(`position fen ${fen}`);
      this.#post(`go movetime ${movetime}`);
    });
    return this.#enqueue(job);
  }

  /** Все ходы, после которых мат ставится не позже чем за within ходов: [{ move, mate }], короткие сверху. */
  findMates(fen, { movetime = 1500, within = 8 } = {}) {
    const job = () => new Promise((resolve) => {
      const found = new Map();
      this.#listener = (line) => {
        if (line.startsWith('info')) {
          const m = parseMateLine(line);
          if (m && m.mate <= within) found.set(m.move, Math.min(m.mate, found.get(m.move) ?? Infinity));
        } else if (line.startsWith('bestmove')) {
          this.#post('setoption name MultiPV value 1');
          resolve([...found].map(([move, mate]) => ({ move, mate })).sort((a, b) => a.mate - b.mate));
        }
      };
      this.#post('setoption name MultiPV value 250');
      this.#post(`position fen ${fen}`);
      this.#post(`go movetime ${movetime}`);
    });
    return this.#enqueue(job);
  }

  #enqueue(job) {
    const result = this.#queue.then(job);
    this.#queue = result.catch(() => {});
    return result;
  }
}

/** Запускает движок в отдельном потоке браузера. Отклоняется, если он не загрузился. */
export function startEngine() {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url));
    const engine = new Engine((command) => worker.postMessage(command));
    worker.onmessage = (e) => engine.receive(String(e.data));
    const fail = () => { worker.terminate(); reject(new Error('The engine did not load. Check your connection and refresh the page.')); };
    const timer = setTimeout(fail, 60000);       // медленный интернет на телефоне
    worker.onerror = () => { clearTimeout(timer); fail(); };
    engine.ready.then(() => { clearTimeout(timer); resolve(engine); });
  });
}
