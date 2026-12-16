// Debugger granularity for statements spanning several lines: a line event
// fires at each statement's start and again whenever evaluation reaches a
// later source line, so stepping walks a multi-line condition or call chain
// line by line, breakpoints on continuation lines hit, and pauses, errors and
// the call stack all name the same line.

import { describe, expect, it } from "vitest";
import { makeVM } from "./testutil";

const SRC = [
  "function step() {", // 1
  "  const xs = [3, 1, 2];", // 2
  "  if (xs.length > 2 &&", // 3
  "      xs[0] > 1 &&", // 4
  "      xs[1] < 5) {", // 5
  "    log('yes');", // 6
  "  }", // 7
  "  const ys = xs", // 8
  "    .map((x) => x * 2)", // 9
  "    .filter((x) => x > 2)", // 10
  "    .join(',');", // 11
  "  log(ys +", // 12
  "    xs.nope.x);", // 13
  "}",
].join("\n");

function trace(setup: (vm: ReturnType<typeof makeVM>["vm"]) => void, label: (line: number, depth: number, stackLine: number) => string): string[] {
  const { vm } = makeVM(SRC);
  setup(vm);
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    const r = vm.step();
    if (r.status !== "paused") {
      seen.push(r.status === "error" ? `error@${r.error.line}` : r.status);
      break;
    }
    seen.push(label(r.line, r.depth, vm.getCallStack()[0]!.line));
  }
  return seen;
}

describe("multi-line statements", () => {
  it("step into walks every line of a condition and a call chain, entering callbacks", () => {
    expect(trace((vm) => vm.setStepMode("into"), (l, d) => `${l}@${d}`)).toEqual(
      ["2@1", "3@1", "4@1", "5@1", "6@1", "8@1", "9@1", "9@3", "9@3", "9@3", "10@1", "10@3", "10@3", "10@3", "11@1", "12@1", "13@1", "error@13"],
    );
  });

  it("step over walks the same lines without entering callbacks", () => {
    expect(trace((vm) => vm.setStepMode("over"), (l, d) => `${l}@${d}`)).toEqual(["2@1", "3@1", "4@1", "5@1", "6@1", "8@1", "9@1", "10@1", "11@1", "12@1", "13@1", "error@13"]);
  });

  it("breakpoints on continuation lines hit, and the pause, the stack and the error agree on the line", () => {
    for (const bp of [4, 5, 11, 13]) expect(trace((vm) => vm.setBreakpoints([bp]), (l, _d, s) => `${l}/${s}`), `line ${bp}`).toEqual([`${bp}/${bp}`, "error@13"]);
    // an inline callback belongs to the statement on its line: the breakpoint pauses once, for the chain
    expect(trace((vm) => vm.setBreakpoints([9]), (l, _d, s) => `${l}/${s}`)).toEqual(["9/9", "error@13"]);
  });

  it("a runtime error names the line of the failing part, not the statement's first line", () => {
    const { vm } = makeVM(SRC);
    const r = vm.step();
    expect(r).toMatchObject({ status: "error", error: { line: 13 } });
  });
});

// A line breakpoint fires in the function whose statement is on that line, not
// inside a function expression or arrow that starts on the same line.
describe("breakpoints and callbacks on the same line", () => {
  const run = (src: string, setup: (vm: ReturnType<typeof makeVM>["vm"]) => void): string[] => {
    const { vm } = makeVM(src);
    setup(vm);
    const seen: string[] = [];
    for (let i = 0; i < 60; i++) {
      const r = vm.step();
      if (r.status !== "paused") {
        seen.push(r.status);
        break;
      }
      seen.push(`${r.line}:${vm.getCallStack()[0]!.name}`);
    }
    return seen;
  };

  const INLINE = [
    "function get_rank(left_ranks) {", // 1
    "  if (left_ranks.some(r=>r===null)) {", // 2
    "    return 0;", // 3
    "  }", // 4
    "  return left_ranks.map(function (r) { return r + 1; }).length;", // 5
    "}", // 6
    "function step() {", // 7
    "  get_rank([1, 2, 3]);", // 8
    "}", // 9
  ].join("\n");

  it("an inline arrow or function expression doesn't re-trigger its line's breakpoint", () => {
    expect(run(INLINE, (vm) => vm.setBreakpoints([2, 5]))).toEqual(["2:get_rank", "5:get_rank", "ok"]);
  });

  it("step into still enters the inline arrow", () => {
    const { vm } = makeVM(INLINE);
    vm.setBreakpoints([2]);
    expect(vm.step()).toMatchObject({ status: "paused", line: 2, depth: 2 });
    vm.setStepMode("into");
    expect(vm.step()).toMatchObject({ status: "paused", line: 2, depth: 4 }); // r=>r===null, under Array.some
    expect(vm.getCallStack().map((f) => f.name)).toEqual(["(anonymous)", "Array.some", "get_rank", "step"]);
  });

  it("a callback whose body is on its own lines hits breakpoints there, once per call", () => {
    const src = [
      "function step() {", // 1
      "  const xs = [1, 2, 3].filter((x) => {", // 2
      "    return x > 1;", // 3
      "  });", // 4
      "  const ys = xs.map((y) =>", // 5
      "    y * 2);", // 6
      "}",
    ].join("\n");
    expect(run(src, (vm) => vm.setBreakpoints([2, 3, 5, 6]))).toEqual(["2:step", "3:(anonymous)", "3:(anonymous)", "3:(anonymous)", "5:step", "6:(anonymous)", "6:(anonymous)", "ok"]);
  });

  it("a one-line function declaration still hits its breakpoint on every call", () => {
    const src = ["function twice(x) { return x * 2; }", "function step() {", "  twice(1);", "  twice(2);", "}"].join("\n");
    expect(run(src, (vm) => vm.setBreakpoints([1]))).toEqual(["1:twice", "1:twice", "ok"]);
  });
});
