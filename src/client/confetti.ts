//purity:shell
import { bitsAt, canvasSize, colours, fall, nextFrame, pieceAt, type Bit } from "./confetti-bits.js";

export const confetti = () => {
  const canvas = document.getElementById("confetti") as HTMLCanvasElement | null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!canvas || still) return;
  const ctx = canvas.getContext("2d")!;
  const dpr = devicePixelRatio || 1;
  const size = () => {
    const { width, height } = canvasSize(innerWidth, innerHeight, dpr);
    canvas.setAttribute("width", width);
    canvas.setAttribute("height", height);
  };
  size();
  addEventListener("resize", size);
  const palette = colours(getComputedStyle(document.documentElement).getPropertyValue("--accent"));
  const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
  const paint = (b: Bit, frame: number) => {
    const piece = pieceAt(b, frame, dpr);
    ctx.save();
    ctx.translate(...piece.at);
    ctx.rotate(piece.turn);
    ctx.fillStyle = piece.colour;
    ctx.fillRect(...piece.rect);
    ctx.restore();
  };
  const tick = (bits: Bit[], frame: number) => {
    clear();
    const fallen = bits.map(fall);
    fallen.forEach((b) => paint(b, frame));
    const next = nextFrame(frame);
    return next === undefined ? clear() : requestAnimationFrame(() => tick(fallen, next));
  };
  const bits = bitsAt(Math.random, innerWidth, innerHeight, palette);
  requestAnimationFrame(() => tick(bits, 0));
};
