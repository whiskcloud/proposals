//purity:shell
import { holder } from "./holder.js";
import { post, postForm } from "./post.js";
import { autosave, submitForm, uploadFile, type Stored } from "./staff-flows.js";
import { asButton, autosaved, hidesRange, savedText, textEntries, type Autosave } from "./staff-rules.js";

const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
const demo = document.body.hasAttribute("data-demo");

const fieldsOf = (f: HTMLFormElement, submitter?: HTMLElement | null) => new URLSearchParams(textEntries(new FormData(f, asButton(submitter)).entries()));

const flashSaved = (f: HTMLFormElement, ok: boolean, text?: string) =>
  $$(".saved", f).forEach((el) => {
    el.classList.toggle("err", !ok);
    el.lastChild!.replaceWith(savedText(ok, text));
    el.classList.add("on");
    if (ok) setTimeout(() => el.classList.remove("on"), 1800);
  });

$$<HTMLFormElement>("form[data-autosave]").forEach((f) => {
  const state = holder<Autosave, Partial<Autosave>>({ timer: undefined, pending: false }, autosaved);
  const save = () => {
    state.send({ timer: undefined, pending: false });
    void autosave({ send: () => postForm(f.action, fieldsOf(f), { "x-autosave": "1" }), show: (ok, text) => flashSaved(f, ok, text) });
  };
  const soon = () => {
    clearTimeout(state.read().timer);
    state.send({ pending: true, timer: setTimeout(save, 700) });
  };
  f.addEventListener("input", soon);
  f.addEventListener("change", soon);
  f.addEventListener("submit", () => {
    clearTimeout(state.read().timer);
    state.send({ pending: false });
  });
  addEventListener("pagehide", () => {
    const { pending } = state.read();
    if (pending) navigator.sendBeacon?.(f.action, new Blob([fieldsOf(f).toString()], { type: "application/x-www-form-urlencoded" }));
  });
});

const replacePage = (html: string) => {
  const page = new DOMParser().parseFromString(html, "text/html");
  document.body.replaceWith(document.adoptNode(page.body));
};

document.addEventListener("submit", (e) => {
  const f = e.target as HTMLFormElement;
  void submitForm({
    question: f.dataset.confirm,
    demo,
    method: f.method,
    confirm: (question) => confirm(question),
    stop: () => e.preventDefault(),
    send: () => postForm(f.action, fieldsOf(f, e.submitter)),
    alert: (text) => alert(text),
    go: (url) => location.assign(url),
    replace: replacePage,
  });
});

const storeFile = (up: Stored, file: File, onProgress: (loaded: number, total: number) => void) =>
  new Promise<number>((resolve, reject) => {
    const form = new FormData();
    Object.entries(up.fields ?? {}).forEach(([k, v]) => form.append(k, v));
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", up.url);
    xhr.upload.addEventListener("progress", (e) => e.lengthComputable && onProgress(e.loaded, e.total));
    xhr.addEventListener("error", reject);
    xhr.addEventListener("load", () => resolve(xhr.status));
    xhr.send(form);
  });

$$<HTMLLabelElement>("[data-upload]").forEach((label) => {
  const input = label.querySelector<HTMLInputElement>("input[type=file]")!;
  const status = label.parentElement?.querySelector<HTMLElement>("[data-upload-status]");
  const url = label.dataset.upload!;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    void uploadFile(
      { say: (t) => status?.replaceChildren(t), post: (data) => post(url, data), store: (up, onProgress) => storeFile(up, file, onProgress), reload: () => location.reload() },
      file,
    );
  });
});

document.addEventListener("click", async (e) => {
  const b = (e.target as Element | null)?.closest<HTMLButtonElement>("[data-copy]");
  const input = b ? (document.getElementById(b.dataset.copy!) as HTMLInputElement | null) : null;
  if (!b || !input) return;
  input.select();
  await navigator.clipboard?.writeText(input.value).catch(() => document.execCommand("copy"));
  b.classList.add("done");
  setTimeout(() => b.classList.remove("done"), 1500);
});

document.addEventListener("submit", (e) => {
  const f = e.target as HTMLFormElement;
  const busy = f.hasAttribute("data-busy");
  if (!busy) return;
  const b = f.querySelector<HTMLButtonElement>("button[type=submit]");
  if (!b) return;
  b.setAttribute("aria-busy", "true");
  setTimeout(() => b.toggleAttribute("disabled", true), 0);
});

$$<HTMLSelectElement>("select[name=qtymode]").forEach((s) =>
  s.addEventListener("change", () => {
    const range = s.closest(".item-ed")?.querySelector<HTMLElement>("[data-qty-range]");
    const hidden = hidesRange(s.value);
    range?.toggleAttribute("hidden", hidden);
  }),
);

const grow = (t: HTMLTextAreaElement) => {
  t.style.setProperty("height", "auto");
  t.style.setProperty("height", `${t.scrollHeight + 2}px`);
};
$$<HTMLTextAreaElement>("textarea[data-grow], .item-ed textarea").forEach((t) => {
  grow(t);
  t.addEventListener("input", () => grow(t));
});
