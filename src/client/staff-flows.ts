import { problem, type Answer } from "./challenge.js";
import { declines, progressText, refused, saveFailure, staysNative } from "./staff-rules.js";

type Reply = { readonly ok: boolean; readonly json: () => Promise<unknown> };

export type SaveBox = { readonly send: () => Promise<Reply>; readonly show: (ok: boolean, text?: string) => void };

const whyNot = (res: Reply | null) => (res ? res.json().catch(() => ({})) : Promise.resolve({}));

export const autosave = (box: SaveBox) =>
  box
    .send()
    .catch(() => null)
    .then((res) => (res?.ok ? box.show(true) : whyNot(res).then((body) => box.show(false, saveFailure(body as { error?: { message?: string } })))));

type Page = { readonly redirected: boolean; readonly url: string; readonly text: () => Promise<string> };

export type Submission = {
  readonly question: string | undefined;
  readonly demo: boolean;
  readonly method: string;
  readonly confirm: (question: string) => boolean;
  readonly stop: () => void;
  readonly send: () => Promise<Page>;
  readonly alert: (text: string) => void;
  readonly go: (url: string) => void;
  readonly replace: (html: string) => void;
};

const landed = (s: Submission, res: Page | null) => {
  if (!res) return s.alert("No connection. Try again.");
  if (res.redirected) return s.go(res.url);
  return res.text().then((html) => s.replace(html));
};

export const submitForm = (s: Submission) => {
  if (declines(s.question, s.confirm)) return Promise.resolve(s.stop());
  if (staysNative(s.demo, s.method)) return Promise.resolve();
  s.stop();
  return s
    .send()
    .catch(() => null)
    .then((res) => landed(s, res));
};

export type Stored = { id: string; url: string; fields: Record<string, string> };

export type Uploading = {
  readonly say: (text: string) => void;
  readonly post: (data: unknown) => Promise<Answer>;
  readonly store: (up: Stored, onProgress: (loaded: number, total: number) => void) => Promise<number>;
  readonly reload: () => void;
};

const attach = (u: Uploading, uploadId: string) => {
  u.say("Saving…");
  return u
    .post({ upload_id: uploadId })
    .catch(() => null)
    .then((saved) => (saved?.ok ? u.reload() : u.say(saved ? problem(saved) : "Uploaded, but not saved. Try again.")));
};

const storeFile = (u: Uploading, up: Stored) =>
  u
    .store(up, (loaded, total) => u.say(progressText(loaded, total)))
    .then(
      (status) => (refused(status) ? u.say(`Storage refused the file (${status}).`) : attach(u, up.id)),
      () => u.say("The upload failed. Try again."),
    );

export const uploadFile = (u: Uploading, file: { name: string; type: string; size: number }) => {
  u.say("Getting ready…");
  return u
    .post({ filename: file.name, content_type: file.type || "image/jpeg", size: file.size })
    .catch(() => null)
    .then((ask) => {
      if (!ask?.ok) return u.say(ask ? problem(ask) : "No connection. Try again.");
      return storeFile(u, ask.body as Stored);
    });
};
