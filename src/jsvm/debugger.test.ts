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
    // a callback on its own line pauses once for the chain and once per call
    expect(trace((vm) => vm.setBreakpoints([9]), (l, _d, s) => `${l}/${s}`)).toEqual(["9/9", "9/9", "9/9", "9/9", "error@13"]);
  });

  it("a runtime error names the line of the failing part, not the statement's first line", () => {
    const { vm } = makeVM(SRC);
    const r = vm.step();
    expect(r).toMatchObject({ status: "error", error: { line: 13 } });
  });
});
