// Web Worker entry: glue between postMessage and SimHost.

import { SimHost } from "./host";
import type { FromWorker, ToWorker } from "./protocol";
import { createRuntime } from "./runtime";

// The project's lib is DOM (shared with the UI); describe the bits of the worker scope we use.
const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

const host = new SimHost({
  post: (msg: FromWorker) => scope.postMessage(msg),
  now: () => performance.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  createRuntime,
});

// Serialise message handling so an async load can't interleave with later messages.
let chain: Promise<void> = Promise.resolve();
scope.onmessage = (e: MessageEvent<ToWorker>) => {
  chain = chain.then(() => host.handle(e.data));
};
