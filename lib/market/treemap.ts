// Squarified treemap layout (Bruls, Huizing and van Wijk, 2000). Pure; shared by the heatmap page and its tests.

export type TreemapInput<T> = { size: number; item: T };
export type TreemapTile<T> = { x: number; y: number; w: number; h: number; item: T };

function worst(row: number[], side: number): number {
  const s = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row), min = Math.min(...row);
  return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
}

/**
 * Lays out items with positive size in a w × h rectangle so that each tile's area is proportional to its size and
 * aspect ratios stay close to 1. Items with a non-positive or non-finite size are dropped (the caller discloses
 * them). Tiles are emitted largest first.
 */
export function squarify<T>(inputs: TreemapInput<T>[], w: number, h: number): TreemapTile<T>[] {
  const items = inputs.filter((x) => Number.isFinite(x.size) && x.size > 0).sort((a, b) => b.size - a.size);
  const total = items.reduce((a, b) => a + b.size, 0);
  if (!items.length || w <= 0 || h <= 0) return [];
  const scale = (w * h) / total;
  const areas = items.map((x) => x.size * scale);
  const out: TreemapTile<T>[] = [];
  let x = 0, y = 0, rw = w, rh = h, i = 0;
  while (i < items.length) {
    const side = Math.min(rw, rh);
    const row = [areas[i]];
    let j = i + 1;
    while (j < items.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const sum = row.reduce((a, b) => a + b, 0);
    if (rw >= rh) {
      // Lay the row out as a column on the left.
      const cw = sum / rh;
      let cy = y;
      row.forEach((a, k) => {
        const th = k === row.length - 1 ? y + rh - cy : a / cw;
        out.push({ x, y: cy, w: cw, h: th, item: items[i + k].item });
        cy += th;
      });
      x += cw;
      rw -= cw;
    } else {
      // Lay the row out as a strip along the top.
      const rhh = sum / rw;
      let cx = x;
      row.forEach((a, k) => {
        const tw = k === row.length - 1 ? x + rw - cx : a / rhh;
        out.push({ x: cx, y, w: tw, h: rhh, item: items[i + k].item });
        cx += tw;
      });
      y += rhh;
      rh -= rhh;
    }
    i = j;
  }
  return out;
}
