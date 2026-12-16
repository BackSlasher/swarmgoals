import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cantFormatMessage, FORMAT_OPTIONS, formatCode, textChanges } from "./format";

const fmt = async (code: string): Promise<string> => {
  const r = await formatCode(code);
  if (!r.ok) throw new Error(r.message);
  return r.code;
};

const apply = (a: string, changes: ReturnType<typeof textChanges>): string => {
  let out = "";
  let at = 0;
  for (const c of changes) {
    expect(c.from).toBeGreaterThanOrEqual(at);
    out += a.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + a.slice(at);
};

describe("formatCode", () => {
  it("uses the starters' style", () => {
    expect(FORMAT_OPTIONS).toMatchObject({ parser: "acorn", printWidth: 80, tabWidth: 2, useTabs: false, semi: true, singleQuote: false, arrowParens: "always", trailingComma: "all" });
  });

  it("formats user-style code sensibly", async () => {
    const src = `function calc_rank() {
    const left_ranks = neighbors().filter(n=>n.dx < 0).map(n=>n.data).map(d=>{
      if ("rank" in d) {
        return d["rank"];
      } else {
        return null
      }
    });
}
`;
    expect(await fmt(src)).toBe(`function calc_rank() {
  const left_ranks = neighbors()
    .filter((n) => n.dx < 0)
    .map((n) => n.data)
    .map((d) => {
      if ("rank" in d) {
        return d["rank"];
      } else {
        return null;
      }
    });
}
`);
  });

  it("applies the style: indent, semicolons, double quotes, arrow parens, line width", async () => {
    expect(await fmt("if (x) {\n\tlight('a')\n}\n")).toBe('if (x) {\n  light("a");\n}\n');
    expect(await fmt("const f = a=>a+1\n")).toBe("const f = (a) => a + 1;\n");
    const long = `const total = plan().filter((p) => p.x > 0 && p.y > 0).map((p) => p.r + p.g + p.b).length;\n`;
    const out = await fmt(long);
    expect(out.split("\n").every((l) => l.length <= 80)).toBe(true);
    expect(out.split("\n").length).toBeGreaterThan(2);
    expect(await fmt("const o = {\n  a: 1,\n  b: 2\n};\n")).toBe("const o = {\n  a: 1,\n  b: 2,\n};\n");
  });

  it("keeps comments", async () => {
    const src = `// header
let t = 0;   // ticks
/* block
   comment */
function step() {
  // inside
  t += 1; /* trailing */
  if (t > 3) {
    // empty branch, explained
  }
}
`;
    const out = await fmt(src);
    for (const c of ["// header", "// ticks", "/* block\n   comment */", "// inside", "/* trailing */", "// empty branch, explained"]) expect(out).toContain(c);
  });

  it("is idempotent", async () => {
    const messy = "let a=1;function step(){if(a){move(0,1)}else{light(1,2,3)}\n// done\n}\n";
    const once = await fmt(messy);
    expect(await fmt(once)).toBe(once);
  });

  it("reports a parse error with its line, and changes nothing", async () => {
    const r = await formatCode("let a = 1;\nfunction step() {\n  if (x {\n  }\n}\n");
    expect(r).toEqual({ ok: false, line: 3, message: "Can't format: fix the error on line 3 first." });
    expect(await formatCode("const s = 'open\n")).toMatchObject({ ok: false, line: 1 });
    expect(cantFormatMessage(null)).toBe("Can't format: fix the error first.");
  });
});

describe("textChanges", () => {
  it("turns a into b with small edits that keep unchanged tokens", () => {
    const a = "function step() {\n    if (x) {\n        move(0,1)\n    }\n}\n";
    const b = "function step() {\n  if (x) {\n    move(0, 1);\n  }\n}\n";
    const ch = textChanges(a, b);
    expect(apply(a, ch)).toBe(b);
    // only whitespace and the semicolon are touched: every token of code stays in place
    for (const c of ch) expect(a.slice(c.from, c.to) + c.insert).toMatch(/^[\s;]*$/);
  });

  it("handles empty, identical and unrelated texts", () => {
    expect(textChanges("x", "x")).toEqual([]);
    expect(apply("", textChanges("", "abc\n"))).toBe("abc\n");
    expect(apply("abc\n", textChanges("abc\n", ""))).toBe("");
    const a = "let q = [1, 2, 3];\n";
    const b = "while (true) {}\n";
    expect(apply(a, textChanges(a, b))).toBe(b);
  });

  it("is exact on random edits", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    const pieces = ["a", "b", " ", "  ", "\n", "(", ")", ";", "foo", "bar", "{", "}", "\t"];
    for (let i = 0; i < 200; i++) {
      const gen = () => Array.from({ length: rnd(40) }, () => pieces[rnd(pieces.length)]).join("");
      const a = gen();
      const b = rnd(2) ? gen() : a.replace(/ +/g, rnd(2) ? "" : "   ");
      expect(apply(a, textChanges(a, b))).toBe(b);
    }
  });
});

// Every level starter, reference solution and decoy: it parses, keeps its comments, and a
// second pass changes nothing. How much the first pass would change is printed (the content
// isn't reformatted: this is a report).
describe("level content", () => {
  const root = new URL("../levels/", import.meta.url);
  const files: string[] = [];
  for (const d of ["starter", "solutions"]) for (const f of readdirSync(new URL(d, root)).sort()) if (f.endsWith(".js")) files.push(`${d}/${f}`);
  for (const lv of readdirSync(new URL("decoys", root)).sort()) for (const f of readdirSync(new URL(`decoys/${lv}`, root)).sort()) if (f.endsWith(".js")) files.push(`decoys/${lv}/${f}`);

  it("formats every starter, solution and decoy, idempotently, keeping comments", async () => {
    expect(files.length).toBeGreaterThan(10);
    const report: string[] = [];
    for (const f of files) {
      const src = readFileSync(new URL(f, root), "utf8");
      const out = await fmt(src);
      expect(await fmt(out), f).toBe(out);
      const comments = (s: string) => (s.match(/\/\/[^\n]*|\/\*[^]*?\*\//g) ?? []).map((c) => c.trimEnd());
      expect(comments(out), f).toEqual(comments(src));
      const kept = new Set(out.split("\n"));
      const lines = src.split("\n");
      const changed = lines.filter((l) => !kept.has(l)).length;
      report.push(`${f.padEnd(52)} ${String(changed).padStart(3)} of ${lines.length} lines`);
    }
    console.log(`Format code over the level content (lines that would change):\n${report.join("\n")}`);
  });
});
