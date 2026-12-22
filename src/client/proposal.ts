//purity:shell
import { confetti } from "./confetti.js";
import { holder } from "./holder.js";
import { post, problem } from "./post.js";
import { changed, docked, drawing, inked, isDrawn, isOpen, isPreview, padPoint, showsDock, signatureFrom, signatureKind, takesChoices, type Data, type Ink, type Point } from "./proposal-state.js";
import { normalise, type Selections } from "../pricing.js";

const data = JSON.parse(document.getElementById("data")!.textContent!) as Data;
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

const selection = holder(normalise(data.sections, data.selections), changed(data.sections));

const setText = (key: string, value: string) => $$(`[data-t="${key}"]`).forEach((el) => el.replaceChildren(value));

const draw = (sel: Selections) => {
  const view = drawing(data, sel);
  for (const line of view.lines) {
    const row = $(`[data-line="${line.id}"]`);
    if (!row) continue;
    row.classList.toggle("off", line.off);
    $(`[data-amount="${line.id}"]`, row)!.replaceChildren(line.amount);
    $(`[data-meta="${line.id}"]`, row)!.replaceChildren(line.meta);
  }
  $(`[data-block="once"]`)?.classList.toggle("hidden", !view.hasOnce);
  $(`[data-block="month"]`)?.classList.toggle("hidden", !view.hasMonth);
  view.texts.forEach(([key, value]) => setText(key, value));
  const dock = $("#dock b");
  dock?.classList.remove("bump");
  void dock?.offsetWidth;
  dock?.classList.add("bump");
};

const change = (next: Partial<Selections>) => draw(selection.send(next));

const choosing = takesChoices(data);
if (choosing) {
  $$<HTMLInputElement>("[data-opt]").forEach((el) =>
    el.addEventListener("change", () => change({ optional: { ...selection.read().optional, [el.dataset.opt!]: el.checked } })),
  );
  $$<HTMLInputElement>("[data-pick]").forEach((el) =>
    el.addEventListener("change", () => el.checked && change({ picks: { ...selection.read().picks, [el.dataset.pick!]: Number(el.value) } })),
  );
  $$<HTMLInputElement>("[data-qty]").forEach((el) => {
    const set = (n: number) => {
      change({ quantities: { ...selection.read().quantities, [el.dataset.qty!]: n } });
      el.value = String(selection.read().quantities[el.dataset.qty!]);
    };
    el.addEventListener("change", () => set(Number(el.value)));
    el.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("[data-step]").forEach((b) =>
      b.addEventListener("click", () => set(Number(el.value) + Number(b.dataset.step))),
    );
  });
  draw(selection.read());
}

const dock = $("#dock");
if (dock) {
  const scroll = holder({ pastCover: false, atEnd: false }, docked);
  const show = (next: { pastCover?: boolean; atEnd?: boolean }) => dock.classList.toggle("on", showsDock(scroll.send(next)));
  new IntersectionObserver(([e]) => show({ pastCover: !e.isIntersecting }), { threshold: 0.15 }).observe($(".cover")!);
  const end = $(".accept-card");
  if (end) new IntersectionObserver(([e]) => show({ atEnd: e.isIntersecting })).observe(end);
}

const open = isOpen(data);
if (open) {
  const viewed = holder(false, () => true);
  const count = () => {
    const skip = viewed.read() || document.hidden;
    if (skip) return;
    viewed.send(undefined);
    void post(`/p/${data.token}/viewed`, {}).catch(() => undefined);
  };
  setTimeout(count, 2000);
  document.addEventListener("visibilitychange", () => setTimeout(count, 2000));
}

$$<HTMLFormElement>("[data-ask]").forEach((f) =>
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const btn = $<HTMLButtonElement>("button[type=submit]", f)!;
    btn.toggleAttribute("disabled", true);
    const a = await post(`/p/${data.token}/questions`, Object.fromEntries(fd)).catch(() => null);
    if (a?.ok) return location.replace(`/p/${data.token}#questions`), location.reload();
    $(".err", f)!.replaceChildren(a ? problem(a) : "No connection. Try again.");
    btn.toggleAttribute("disabled", false);
  }),
);

const acceptDialog = $<HTMLDialogElement>("#accept");
const declineDialog = $<HTMLDialogElement>("#decline");
$$("[data-open-accept]").forEach((b) => b.addEventListener("click", () => acceptDialog?.showModal()));
$$("[data-open-decline]").forEach((b) => b.addEventListener("click", () => declineDialog?.showModal()));
$$("[data-close]").forEach((b) => b.addEventListener("click", () => (b.closest("dialog") as HTMLDialogElement).close()));

if (acceptDialog) {
  const f = $<HTMLFormElement>("form", acceptDialog)!;
  const name = $<HTMLInputElement>("[name=name]", f)!;
  const typed = $("[data-typed]", f)!;
  const canvas = $<HTMLCanvasElement>("canvas", f)!;
  const clear = $<HTMLButtonElement>("[data-clear]", f)!;
  const kind = () => signatureKind(new FormData(f).get("sigkind"));
  const ctx = canvas.getContext("2d")!;
  const ink = holder<Point[][], Ink>([], inked);

  const paint = () => {
    const r = canvas.getBoundingClientRect();
    canvas.setAttribute("width", String(r.width * devicePixelRatio));
    canvas.setAttribute("height", String(r.height * devicePixelRatio));
    ctx.setTransform(canvas.width / 1000, 0, 0, canvas.height / 300, 0, 0);
    ctx.lineWidth = 4;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = getComputedStyle(document.body).color;
    for (const s of ink.read()) {
      ctx.beginPath();
      s.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      const [dot, more] = s;
      if (!more) ctx.lineTo(dot[0] + 1, dot[1]);
      ctx.stroke();
    }
  };
  const mode = () => {
    const drawn = isDrawn(kind());
    canvas.toggleAttribute("hidden", !drawn);
    clear.toggleAttribute("hidden", !drawn);
    typed.toggleAttribute("hidden", drawn);
    typed.replaceChildren(name.value);
    if (drawn) paint();
  };
  name.addEventListener("input", mode);
  $$<HTMLInputElement>("[name=sigkind]", f).forEach((r) => r.addEventListener("change", mode));
  acceptDialog.addEventListener("toggle", mode);
  clear.addEventListener("click", () => {
    ink.send({ kind: "clear" });
    paint();
  });

  const at = (e: PointerEvent) => padPoint(e, canvas.getBoundingClientRect());
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    ink.send({ kind: "start", at: at(e) });
    paint();
  });
  canvas.addEventListener("pointermove", (e) => {
    const drawingNow = canvas.hasPointerCapture(e.pointerId) && ink.read().length > 0;
    if (!drawingNow) return;
    ink.send({ kind: "move", at: at(e) });
    paint();
  });

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const btn = $<HTMLButtonElement>("button[type=submit]", f)!;
    const err = $(".err", f)!;
    const preview = isPreview(data);
    if (preview) return void err.replaceChildren("Preview only. Your client signs here.");
    const signature = signatureFrom(kind(), ink.read(), fd.get("name"));
    btn.toggleAttribute("disabled", true);
    btn.lastChild!.replaceWith(" Signing…");
    const a = await post(`/p/${data.token}/accept`, { name: fd.get("name"), email: fd.get("email"), signature, selections: selection.read() }).catch(() => null);
    if (a?.ok) return void location.assign(`/p/${data.token}?accepted=1#accepted`);
    err.replaceChildren(a ? problem(a) : "No connection. Try again.");
    btn.toggleAttribute("disabled", false);
    btn.lastChild!.replaceWith(" Accept and sign");
  });
}

if (declineDialog) {
  const f = $<HTMLFormElement>("form", declineDialog)!;
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const preview = isPreview(data);
    if (preview) return void $(".err", f)!.replaceChildren("Preview only.");
    const a = await post(`/p/${data.token}/decline`, { reason: new FormData(f).get("reason") }).catch(() => null);
    if (a?.ok) return void location.reload();
    $(".err", f)!.replaceChildren(a ? problem(a) : "No connection. Try again.");
  });
}

confetti();
