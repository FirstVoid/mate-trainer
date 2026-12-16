// Таблица эндшпилей Lichess: точное расстояние до мата, пока на доске не больше пяти фигур.

/** Выигрывающие ходы из ответа таблицы: [{ move, mate }], короткие сверху. */
export function readTable(data) {
  // dtm — полуходов до мата с точки зрения соперника, поэтому отрицательное.
  return data.moves.filter((m) => m.category === 'loss' && Number.isInteger(m.dtm))
    .map((m) => ({ move: m.uci, mate: 1 + Math.abs(m.dtm) / 2 }))
    .sort((a, b) => a.mate - b.mate);
}

const known = new Map();

/** То же для позиции. null, если таблица недоступна. Отправляется только расстановка фигур. */
export function winningMoves(fen) {
  const [placement, turn] = fen.split(' ');
  const key = `${placement}_${turn}_-_-_0_1`;
  if (!known.has(key)) {
    known.set(key, (async () => {
      try {
        const response = await fetch(`https://tablebase.lichess.ovh/standard?fen=${key}`, { signal: AbortSignal.timeout(4000) });
        return response.ok ? readTable(await response.json()) : null;
      } catch {
        return null;
      }
    })());
  }
  return known.get(key);
}
