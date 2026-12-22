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

export const colours = (accent: string) => [accent.trim() || "#1d6b57", "#f6c344", "#4cb3a3", "#6c7ce0", "#ef6f9a"];

export const canvasSize = (width: number, height: number, dpr: number) => ({ width: String(width * dpr), height: String(height * dpr) });

export const pieceAt = (b: Bit, frame: number, dpr: number) => ({
  at: [b.x * dpr, b.y * dpr] as const,
  turn: b.r,
  colour: b.c,
  rect: [(-b.w / 2) * dpr, (-b.h / 2) * dpr, b.w * dpr, b.h * Math.cos(frame / 6 + b.r) * dpr] as const,
});

export const nextFrame = (frame: number) => (frame + 1 < FRAMES ? frame + 1 : undefined);
