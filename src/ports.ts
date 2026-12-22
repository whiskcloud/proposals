import type { Logger } from "pino";
import type { Frozen } from "./model.js";
import type { PostResult } from "./outbound-rules.js";
import type * as store from "./store.js";

export type Io = {
  readonly store: typeof store;
  readonly all: <T extends readonly unknown[] | []>(started: T) => Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly newSecret: () => string;
  readonly demo: boolean;
  readonly baseUrl: () => string;
  readonly link: (token: string) => string;
  readonly img: (uploadId: string, w: number) => string;
  readonly log: Pick<Logger, "info" | "warn" | "error">;
  readonly whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  readonly enqueue: (name: string, data: unknown, dedupeKey?: string) => Promise<void>;
  readonly queueAvailable: () => boolean;
  readonly isPreview: () => boolean;
  readonly post: (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<PostResult>;
  readonly pdf: (f: Frozen, fingerprint: string, link: string) => Promise<Buffer>;
};
