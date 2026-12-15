// Emscripten JS library (passed with --js-library). The only import the C glue
// needs: forward host-API calls to the TypeScript runtime, which installs
// Module.swarmHostCall before creating any drone (see src/vm/index.ts).
//
// Contract: swarmHostCall(handle, op, argsPtr, argsLen) returns 0 (ok),
// 1 (HostError) or 2 (any other exception = engine bug), and writes its reply
// or error message through Module._swarm_res_reserve(n). It must not throw
// and must not call back into Lua.
addToLibrary({
  swarm_host_call: (handle, op, argsPtr, argsLen) =>
    Module["swarmHostCall"](handle, op, argsPtr, argsLen),
});
