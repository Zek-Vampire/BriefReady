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
  "integrations",
] as const;
export type Page = (typeof PAGES)[number];

export type Path =
  | { view: "landing" }
  | { view: "login" | "register"; next: string; demo: boolean }
  | { view: "workspace"; token: string; page: Page; requirement: string };

const INTERNAL = new RegExp(
  "^(?:[A-Za-z0-9_.-]{1,64}/)?(?:" + PAGES.join("|") + ")$",
);

/** Only an internal workspace route may be used as a post-sign-in destination. */
const REQUIREMENT_ID = /^[A-Za-z0-9_.:-]{1,160}$/;

function requirementId(value: string | null) {
  return value && REQUIREMENT_ID.test(value) ? value : "";
}

export function safeNext(value: string | null): string {
  if (!value) return "";
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { return ""; }
  const [path, query, extra] = decoded.split("?");
  if (!INTERNAL.test(path) || extra !== undefined) return "";
  if (query === undefined) return path;
  const params = new URLSearchParams(query);
  const requirement = requirementId(params.get("requirement"));
  return /(?:^|\/)analysis$/.test(path) && requirement && [...params].length === 1
    ? path + "?requirement=" + encodeURIComponent(requirement)
    : "";
}

export function nextPath(path: Extract<Path, { view: "workspace" }>) {
  const route = (path.token ? path.token + "/" : "") + path.page;
  return path.page === "analysis" && path.requirement
    ? route + "?requirement=" + encodeURIComponent(path.requirement)
    : route;
}

export function readPath(): Path {
  const raw = location.hash.slice(1);
  const [path = "", query = ""] = raw.split("?");
  const params = new URLSearchParams(query);
  const parts = path.split("/");
  if (parts.length === 2 && parts[0] === "" && (parts[1] === "login" || parts[1] === "register")) {
    return {
      view: parts[1],
      next: safeNext(params.get("next")),
      demo: params.get("demo") === "1",
    };
  }
  if (/^[A-Za-z0-9_-]{32}$/.test(path)) return { view: "workspace", token: path, page: "new", requirement: "" };
  if (parts.length !== 2 || !safeNext(path.replace(/^\//, ""))) return { view: "landing" };
  const token = parts[0];
  const page = (parts[1] || "new") as Page;
  return {
    view: "workspace",
    token,
    requirement: requirementId(params.get("requirement")),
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
