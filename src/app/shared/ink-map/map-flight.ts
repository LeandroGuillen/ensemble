export interface FlightCamera { x: number; y: number; k: number; }

const CURVE = 1.35;

/**
 * Smooth zoom-and-pan between two cameras (van Wijk and Nuij, 2003): it pulls back just
 * far enough to see both ends. `width` is the viewport width in px; `k` is px per unit.
 */
export function flightPath(from: FlightCamera, to: FlightCamera, width: number): { duration: number; at: (t: number) => FlightCamera } | null {
  const w0 = width / from.k, w1 = width / to.k, dx = to.x - from.x, dy = to.y - from.y, distance = Math.hypot(dx, dy);
  let length: number;
  let position: (t: number) => [share: number, width: number];
  if (distance < 1e-3 * w1) {
    length = Math.abs(Math.log(w1 / w0)) / CURVE;
    const direction = Math.sign(w1 - w0);
    position = t => [t, w0 * Math.exp(direction * CURVE * t * length)];
  } else {
    const b0 = (w1 * w1 - w0 * w0 + CURVE ** 4 * distance * distance) / (2 * w0 * CURVE * CURVE * distance);
    const b1 = (w1 * w1 - w0 * w0 - CURVE ** 4 * distance * distance) / (2 * w1 * CURVE * CURVE * distance);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    length = (r1 - r0) / CURVE;
    position = t => {
      const s = t * length, cosh = Math.cosh(r0);
      return [w0 / (CURVE * CURVE * distance) * (cosh * Math.tanh(CURVE * s + r0) - Math.sinh(r0)), w0 * cosh / Math.cosh(CURVE * s + r0)];
    };
  }
  if (!Number.isFinite(length) || length < 1e-3) return null;
  return {
    duration: Math.max(350, Math.min(1900, length * 230)),
    at: t => {
      const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      const [share, span] = position(eased);
      return { x: from.x + dx * share, y: from.y + dy * share, k: width / span };
    },
  };
}
