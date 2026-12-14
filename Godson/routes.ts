/** Public route model. Existing workspace hashes (#<token>/<page>) keep working. */
export const PAGES = [
  "library",
  "new",
  "analysis",
  "sources",
  "intelligence",
  "assistant",
  "clarify",
  "scope",
  "planning",
  "acceptance",
  "brief",
  "history",
  "workbench",
] as const;
export type Page = (typeof PAGES)[number];

export type Path =
  | { view: "landing" }
  | { view: "login" | "register"; next: string; demo: boolean }
  | { view: "workspace"; token: string; page: Page };

const INTERNAL = new RegExp(
  "^(?:[A-Za-z0-9_.-]{1,64}/)?(?:" + PAGES.join("|") + ")$",
);

/** Only an internal workspace route may be used as a post-sign-in destination. */
export function safeNext(value: string | null): string {
  if (!value) return "";
  const decoded = (() => {
    try {
      return decodeURIComponent(value);
    } catch {
      return "";
    }
  })();
  return INTERNAL.test(decoded) ? decoded : "";
}

export function readPath(): Path {
  const raw = location.hash.slice(1);
  const [path = "", query = ""] = raw.split("?");
  const params = new URLSearchParams(query);
  const parts = path.split("/");
  if (parts[0] === "" && (parts[1] === "login" || parts[1] === "register")) {
    return {
      view: parts[1],
      next: safeNext(params.get("next")),
      demo: params.get("demo") === "1",
    };
  }
  if (!path || path === "/") return { view: "landing" };
  const token = parts[0];
  const page = (parts[1] || "new") as Page;
  return {
    view: "workspace",
    token,
    page: (PAGES as readonly string[]).includes(page) ? page : "new",
  };
}

export function workspaceHref(page: Page, token = ""): string {
  return "#" + token + "/" + page;
}

export function loginHref(next: string, demo = false): string {
  const value = safeNext(next);
  const query = [value ? "next=" + encodeURIComponent(value) : "", demo ? "demo=1" : ""]
    .filter(Boolean)
    .join("&");
  return "#/login" + (query ? "?" + query : "");
}
