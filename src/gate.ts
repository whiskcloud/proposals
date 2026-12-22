const ungated = ["/p/", "/assets/", "/health", "/demo/", "/.whisk/", "/.dev/", "/api/"];

export type Gate = "pass" | "demo-home" | "demo-landing" | "login" | "sign-in";

export const gate = ({ path, method, staff, demo }: { path: string; method: string; staff: boolean; demo: boolean }): Gate => {
  if (ungated.some((p) => path.startsWith(p)) || staff) return "pass";
  if (demo) return method === "GET" ? "demo-landing" : "demo-home";
  return method === "GET" ? "login" : "sign-in";
};

export const uploadedFile = (v: unknown) => (v instanceof File ? v : undefined);

export const isApiPath = (path: string) => path.startsWith("/api/");

export const wantsJson = (path: string, accept: string | undefined, contentType: string | undefined) =>
  isApiPath(path) || !!accept?.includes("json") || !!contentType?.includes("json");

export const reference = (requestId: string) => requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";
