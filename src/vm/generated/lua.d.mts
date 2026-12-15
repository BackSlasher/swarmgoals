// Hand-written types for the Emscripten output (lua.mjs, built by
// native/build.sh). Keep in sync with EXPORTS in that script.

export interface LuaWasmModule {
  HEAPU8: Uint8Array;
  _swarm_new(handle: number, memCap: number, seed: number, budget: number, yieldMode: number): number;
  _swarm_free(drone: number): void;
  _swarm_load(drone: number, src: number, len: number, name: number): number;
  _swarm_step(drone: number): number;
  _swarm_set_line_pause(drone: number, on: number): void;
  /** mode: 0 none, 1 into, 2 over, 3 out */
  _swarm_set_step(drone: number, mode: number): void;
  /** lines: pointer to n int32 line numbers (may be the reply buffer); returns the number set */
  _swarm_set_breakpoints(drone: number, lines: number, n: number): number;
  /** encodes {frames, vars} into the inspect buffer; 0 if the drone is not suspended */
  _swarm_debug_info(drone: number): number;
  /** current program break: linear memory [0, end) holds all VM state */
  _swarm_heap_end(): number;
  _swarm_inspect(drone: number): number;
  _swarm_inspect_ptr(): number;
  _swarm_inspect_len(): number;
  _swarm_mem(drone: number): number;
  _swarm_result(): number;
  _swarm_res_reserve(n: number): number;
  _malloc(n: number): number;
  _free(ptr: number): void;
}

export interface LuaWasmModuleArgs {
  /** Called synchronously from wasm for every host-API call. */
  /** line: the player's source line making the call (-1 if unknown). */
  swarmHostCall(handle: number, op: number, argsPtr: number, argsLen: number, line: number): number;
  wasmBinary?: ArrayBuffer | Uint8Array;
  locateFile?(path: string, prefix: string): string;
}

declare function createLuaModule(args: LuaWasmModuleArgs): Promise<LuaWasmModule>;
export default createLuaModule;
