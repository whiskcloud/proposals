import { problem, type Answer } from "./challenge.js";
import { isPreview, signatureFrom, type Data, type Point } from "./proposal-state.js";
import type { Selections } from "../pricing.js";

export type Post = (url: string, data: unknown) => Promise<Answer>;

export type FormScreen = { readonly say: (text: string) => void; readonly busy: (on: boolean) => void };
export type SigningScreen = FormScreen & { readonly label: (text: string) => void; readonly go: (url: string) => void };

export const refusalText = (a: Answer | null) => (a ? problem(a) : "No connection. Try again.");

const send = (post: Post, url: string, data: unknown) => post(url, data).catch(() => null);

export const askQuestion = (post: Post, screen: FormScreen & { readonly reload: () => void }, token: string, fields: Record<string, unknown>) => {
  screen.busy(true);
  return send(post, `/p/${token}/questions`, fields).then((a) => {
    if (a?.ok) return screen.reload();
    screen.say(refusalText(a));
    screen.busy(false);
  });
};

export type Signing = { readonly kind: "drawn" | "typed"; readonly strokes: Point[][]; readonly name: unknown; readonly email: unknown; readonly selections: Selections };

const signatureSent = (screen: SigningScreen, token: string, a: Answer | null) => {
  if (a?.ok) return screen.go(`/p/${token}?accepted=1#accepted`);
  screen.say(refusalText(a));
  screen.busy(false);
  screen.label(" Accept and sign");
};

export const acceptProposal = (post: Post, screen: SigningScreen, data: Data, signing: Signing) => {
  if (isPreview(data)) return Promise.resolve(screen.say("Preview only. Your client signs here."));
  const { kind, strokes, name, email, selections } = signing;
  const signature = signatureFrom(kind, strokes, name);
  screen.busy(true);
  screen.label(" Signing…");
  return send(post, `/p/${data.token}/accept`, { name, email, signature, selections }).then((a) => signatureSent(screen, data.token, a));
};

export const declineProposal = (post: Post, screen: Pick<FormScreen, "say"> & { readonly reload: () => void }, data: Data, reason: unknown) => {
  if (isPreview(data)) return Promise.resolve(screen.say("Preview only."));
  return send(post, `/p/${data.token}/decline`, { reason }).then((a) => (a?.ok ? screen.reload() : screen.say(refusalText(a))));
};
