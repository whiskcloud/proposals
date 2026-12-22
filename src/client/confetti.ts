//purity:shell
import { bitsAt, fall, FRAMES, type Bit } from "./confetti-bits.js";

export const confetti = () => {
  const canvas = document.getElementById("confetti") as HTMLCanvasElement | null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!canvas || still) return;
  const ctx = canvas.getContext("2d")!;
  const dpr = devicePixelRatio || 1;
  const size = () => {
    canvas.setAttribute("width", String(innerWidth * dpr));
    canvas.setAttribute("height", String(innerHeight * dpr));
  };
  size();
  addEventListener("resize", size);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#1d6b57";
  const colours = [accent, "#f6c344", "#4cb3a3", "#6c7ce0", "#ef6f9a"];
  const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
  const paint = (b: Bit, frame: number) => {
    ctx.save();
    ctx.translate(b.x * dpr, b.y * dpr);
    ctx.rotate(b.r);
    ctx.fillStyle = b.c;
    ctx.fillRect((-b.w / 2) * dpr, (-b.h / 2) * dpr, b.w * dpr, b.h * Math.cos(frame / 6 + b.r) * dpr);
    ctx.restore();
  };
  const tick = (bits: Bit[], frame: number) => {
    clear();
    const fallen = bits.map(fall);
    fallen.forEach((b) => paint(b, frame));
    const more = frame + 1 < FRAMES;
    return more ? requestAnimationFrame(() => tick(fallen, frame + 1)) : clear();
  };
  const bits = bitsAt(Math.random, innerWidth, innerHeight, colours);
  requestAnimationFrame(() => tick(bits, 0));
};
