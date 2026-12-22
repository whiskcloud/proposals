//purity:shell
import { confetti } from "./confetti.js";
import { holder } from "./holder.js";
import { post } from "./post.js";
import { acceptProposal, askQuestion, declineProposal } from "./proposal-flows.js";
import { canvasSize, changed, docked, drawing, inked, inkScale, isDrawn, isOpen, padPoint, penPath, showsDock, signatureKind, takesChoices, type Data, type Ink, type Point } from "./proposal-state.js";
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

const formScreen = (f: HTMLFormElement) => ({ say: (text: string) => $(".err", f)!.replaceChildren(text), reload: () => location.reload() });
const busyButton = (f: HTMLFormElement) => {
  const btn = $<HTMLButtonElement>("button[type=submit]", f)!;
  return { busy: (on: boolean) => btn.toggleAttribute("disabled", on), label: (text: string) => btn.lastChild!.replaceWith(text) };
};

$$<HTMLFormElement>("[data-ask]").forEach((f) =>
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const reload = () => (location.replace(`/p/${data.token}#questions`), location.reload());
    void askQuestion(post, { ...formScreen(f), ...busyButton(f), reload }, data.token, Object.fromEntries(new FormData(f)));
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
    const size = canvasSize(r.width, r.height, devicePixelRatio);
    canvas.setAttribute("width", size.width);
    canvas.setAttribute("height", size.height);
    ctx.setTransform(...inkScale(canvas.width, canvas.height));
    ctx.lineWidth = 4;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = getComputedStyle(document.body).color;
    for (const [first, ...rest] of ink.read().map(penPath)) {
      ctx.beginPath();
      ctx.moveTo(...first);
      rest.forEach((point) => ctx.lineTo(...point));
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

  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const screen = { ...formScreen(f), ...busyButton(f), go: (url: string) => location.assign(url) };
    void acceptProposal(post, screen, data, { kind: kind(), strokes: ink.read(), name: fd.get("name"), email: fd.get("email"), selections: selection.read() });
  });
}

if (declineDialog) {
  const f = $<HTMLFormElement>("form", declineDialog)!;
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    void declineProposal(post, formScreen(f), data, new FormData(f).get("reason"));
  });
}

confetti();
