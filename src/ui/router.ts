// Hash routes (GitHub Pages has no SPA fallback, so the route lives in the
// fragment and coexists with ?dev and the base path):
//   #/<levelId>                 a campaign level, its first test
//   #/<levelId>/<test>          a test: slug of its name ("test-3") or 1-based index
//   #/sandbox                   sandbox mode, last or first premade world
//   #/sandbox/<premadeId>       a premade sandbox world
//   #/sandbox/my/<id>           one of the player's saved sandboxes
// Pure functions; main.ts applies routes and keeps the hash in sync.

export type Route =
  | { mode: "campaign"; levelId: string; test: string | null }
  | { mode: "sandbox"; premade: string | null }
  | { mode: "sandbox-mine"; id: string }
  | { mode: "none" };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  if (!raw) return { mode: "none" };
  const parts = raw.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  if (parts.length === 0) return { mode: "none" };
  if (parts[0] === "sandbox") {
    if (parts[1] === "my" && parts[2]) return { mode: "sandbox-mine", id: parts[2] };
    return { mode: "sandbox", premade: parts[1] ?? null };
  }
  return { mode: "campaign", levelId: parts[0]!, test: parts[1] ?? null };
}

export function formatRoute(r: Route): string {
  const e = encodeURIComponent;
  switch (r.mode) {
    case "campaign":
      return `#/${e(r.levelId)}${r.test ? `/${e(r.test)}` : ""}`;
    case "sandbox":
      return r.premade ? `#/sandbox/${e(r.premade)}` : "#/sandbox";
    case "sandbox-mine":
      return `#/sandbox/my/${e(r.id)}`;
    case "none":
      return "";
  }
}

/** "Test 3" -> "test-3" */
export function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Index of the test a route segment names (slug or 1-based index), or -1. */
export function findTest(tests: readonly { name: string }[], seg: string | null): number {
  if (seg === null) return -1;
  const s = slug(seg);
  const bySlug = tests.findIndex((t) => slug(t.name) === s);
  if (bySlug >= 0) return bySlug;
  if (/^\d+$/.test(seg)) {
    const i = Number(seg) - 1;
    if (i >= 0 && i < tests.length) return i;
  }
  return -1;
}

export function sameRoute(a: Route, b: Route): boolean {
  return formatRoute(a) === formatRoute(b);
}
