// Drone JS subset: compiler + interpreter (see docs/jsvm.md).
export { compileProgram, disassemble, CompileError, type Program, type FuncProto } from "./compile";
export { JsDroneVM, JsRuntime, loadJsRuntime, HOST_ID_BASE, MAX_FRAMES, type DroneSnapshot, type SnapHeap, type SnapValue } from "./vm";
/** Names a script can use, for editor completion and the API docs. */
export { ARRAY_METHOD_NAMES, STRING_METHOD_NAMES, NUMBER_METHOD_NAMES, NATIVES, NAMESPACE_CONSTANTS, FORBIDDEN_GLOBALS } from "./builtins";
