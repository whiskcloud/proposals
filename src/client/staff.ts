//purity:shell
import { holder } from "./holder.js";
import { post, postForm, problem } from "./post.js";
import { asButton, autosaved, hidesRange, progressText, refused, savedText, staysNative, textEntries, type Autosave } from "./staff-rules.js";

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
  const save = async () => {
    state.send({ timer: undefined, pending: false });
    const res = await postForm(f.action, fieldsOf(f), { "x-autosave": "1" }).catch(() => null);
    if (res?.ok) return flashSaved(f, true);
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: { message?: string } }) : {};
    flashSaved(f, false, body.error?.message ?? "No connection");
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

document.addEventListener("submit", async (e) => {
  const f = e.target as HTMLFormElement;
  const declined = f.dataset.confirm ? !confirm(f.dataset.confirm) : false;
  if (declined) return e.preventDefault();
  const native = staysNative(demo, f.method);
  if (native) return;
  e.preventDefault();
  const res = await postForm(f.action, fieldsOf(f, e.submitter)).catch(() => null);
  if (!res) return alert("No connection. Try again.");
  if (res.redirected) return location.assign(res.url);
  const page = new DOMParser().parseFromString(await res.text(), "text/html");
  document.body.replaceWith(document.adoptNode(page.body));
});

$$<HTMLLabelElement>("[data-upload]").forEach((label) => {
  const input = label.querySelector<HTMLInputElement>("input[type=file]")!;
  const status = label.parentElement?.querySelector<HTMLElement>("[data-upload-status]");
  const say = (t: string) => status?.replaceChildren(t);
  const url = label.dataset.upload!;
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    say("Getting ready…");
    const ask = await post(url, { filename: file.name, content_type: file.type || "image/jpeg", size: file.size }).catch(() => null);
    if (!ask?.ok) return say(ask ? problem(ask) : "No connection. Try again.");
    const up = ask.body as { id: string; url: string; fields: Record<string, string> };
    const form = new FormData();
    Object.entries(up.fields ?? {}).forEach(([k, v]) => form.append(k, v));
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", up.url);
    xhr.upload.addEventListener("progress", (e) => e.lengthComputable && say(progressText(e.loaded, e.total)));
    xhr.addEventListener("error", () => say("The upload failed. Try again."));
    xhr.addEventListener("load", async () => {
      const rejected = refused(xhr.status);
      if (rejected) return say(`Storage refused the file (${xhr.status}).`);
      say("Saving…");
      const saved = await post(url, { upload_id: up.id }).catch(() => null);
      if (saved?.ok) location.reload();
      else say(saved ? problem(saved) : "Uploaded, but not saved. Try again.");
    });
    xhr.send(form);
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
