// Обёртка над Stockfish (протокол UCI). Запросы выполняются по очереди.

/** Разбирает строку info. Оценка — с точки зрения того, чей ход. */
export function parseInfo(line) {
  const m = /\bscore (cp|mate) (-?\d+)\b(?! (?:lower|upper)bound)/.exec(line);
  return m ? { [m[1]]: Number(m[2]) } : null;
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
   * mateWithin — остановиться раньше, как только найден мат не длиннее этого числа ходов.
   */
  analyse(fen, { movetime = 200, mateWithin = 0 } = {}) {
    const job = () => new Promise((resolve) => {
      let score = {};
      let stopped = false;
      this.#listener = (line) => {
        if (line.startsWith('info')) {
          score = parseInfo(line) ?? score;
          if (!stopped && score.mate && Math.abs(score.mate) <= mateWithin) {
            stopped = true;
            this.#post('stop');
          }
        } else if (line.startsWith('bestmove')) {
          resolve({ best: line.split(' ')[1], ...score });
        }
      };
      this.#post(`position fen ${fen}`);
      this.#post(`go movetime ${movetime}`);
    });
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
    const fail = () => { worker.terminate(); reject(new Error('Движок не загрузился. Проверь интернет и обнови страницу.')); };
    const timer = setTimeout(fail, 60000);       // медленный интернет на телефоне
    worker.onerror = () => { clearTimeout(timer); fail(); };
    engine.ready.then(() => { clearTimeout(timer); resolve(engine); });
  });
}
