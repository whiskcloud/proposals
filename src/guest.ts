import type { Identity } from "./identity.js";

export const asGuest = (id: Identity, demo: boolean, cookie: string | undefined): Identity =>
  demo && id.audience === "anonymous" && cookie === "1"
    ? { ...id, audience: "team", userId: "demo-guest", email: "guest@example.com", name: "Guest", roles: ["admin"], groups: [] }
    : id;
