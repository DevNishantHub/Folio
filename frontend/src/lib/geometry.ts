export interface Rect { x: number; y: number; w: number; h: number }

/** Rotates a page-relative rect clockwise by a quarter-turn multiple. */
export function rotateRect({ x, y, w, h }: Rect, degrees: number): Rect {
  switch (((degrees % 360) + 360) % 360) {
    case 90:
      return { x: 1 - y - h, y: x, w: h, h: w };
    case 180:
      return { x: 1 - x - w, y: 1 - y - h, w, h };
    case 270:
      return { x: y, y: 1 - x - w, w: h, h: w };
    default:
      return { x, y, w, h };
  }
}
