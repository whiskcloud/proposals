export type Bit = { x: number; y: number; vx: number; vy: number; r: number; vr: number; w: number; h: number; c: string };

export const bitsAt = (random: () => number, width: number, height: number, colours: readonly string[]): Bit[] =>
  Array.from({ length: 160 }, () => ({
    x: width / 2 + (random() - 0.5) * 160, y: height * 0.4,
    vx: (random() - 0.5) * 16, vy: -random() * 16 - 6,
    r: random() * Math.PI, vr: (random() - 0.5) * 0.3,
    w: 6 + random() * 6, h: 8 + random() * 8, c: colours[Math.floor(random() * colours.length)],
  }));

export const fall = (b: Bit): Bit => {
  const vy = b.vy + 0.35;
  const vx = b.vx * 0.99;
  return { ...b, vx, vy, x: b.x + vx, y: b.y + vy, r: b.r + b.vr };
};

export const FRAMES = 260;
