export const asButton = (el?: HTMLElement | null) => (el instanceof HTMLButtonElement ? el : undefined);

export const textEntries = (entries: Iterable<[string, FormDataEntryValue]>): [string, string][] =>
  [...entries].flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : []));

export const savedText = (ok: boolean, text?: string) => (ok ? " Saved" : ` ${text ?? "Not saved"}`);

export const staysNative = (demo: boolean, method: string) => !demo || method.toLowerCase() !== "post";

export const progressText = (loaded: number, total: number) => `Uploading… ${Math.round((loaded / total) * 100)}%`;

export const refused = (status: number) => status >= 300;

export const hidesRange = (mode: string) => mode !== "client";

export type Autosave = { timer: ReturnType<typeof setTimeout> | undefined; pending: boolean };
export const autosaved = (state: Autosave, next: Partial<Autosave>): Autosave => ({ ...state, ...next });

export const saveFailure = (body: { error?: { message?: string } }) => body.error?.message ?? "No connection";

export const declines = (question: string | undefined, confirm: (question: string) => boolean) => (question ? !confirm(question) : false);
