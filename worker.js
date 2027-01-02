import { sample, setValley, TILE, CELL0, CELL1 } from './worldgen.js';
export function makeTile(map, level, tx, tz) {
  const cell = level ? CELL1 : CELL0, out = new Float32Array(TILE * TILE * 4);
  for (let j = 0, k = 0; j < TILE; j++) for (let i = 0; i < TILE; i++, k += 4) {
    const v = sample(map, (tx * TILE + i + .5) * cell, (tz * TILE + j + .5) * cell);
    out[k] = v[0]; out[k + 1] = v[1]; out[k + 2] = v[2]; out[k + 3] = v[3];
  }
  return out;
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  onmessage = e => {
    const m = e.data;
    if (m.valley) return setValley(m.valley, m.n);
    const data = makeTile(m.map, m.level, m.tx, m.tz);
    postMessage({ ...m, data }, [data.buffer]);
  };
}
