//purity:shell
import { randomBytes, randomUUID } from "node:crypto";
import { pdfFor } from "./compiler.js";
import { isDemo } from "./demo.js";
import { postJson } from "./outbound.js";
import type { Io } from "./ports.js";
import * as store from "./store.js";
import { imageUrl } from "./values.js";
import { devStub, enqueue, isPreview, log, queueAvailable, whiskApi } from "./whisk.js";

const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");

const localStorage = devStub();

export const io: Io = {
  store,
  all: (started) => Promise.all(started),
  now: () => new Date(),
  newId: () => randomUUID(),
  newSecret: () => `whsec_${randomBytes(24).toString("base64url")}`,
  demo: isDemo(),
  baseUrl,
  link: (token) => `${baseUrl()}/p/${token}`,
  img: (uploadId, w) => imageUrl(uploadId, w, localStorage),
  log,
  whiskApi,
  enqueue,
  queueAvailable,
  isPreview,
  post: postJson,
  pdf: pdfFor,
};
