// plan(): level-provided, read-only data that every drone carries (a "show file").
//
// The World hands the level's plan to each drone's VM with DroneVM.loadPlan()
// before loading the player's code, so nothing is prepended and the player's
// line numbers are unchanged. The JS VM freezes it (writes raise "plan() data
// is read-only" at the player's line); see docs/jsvm.md.
//
// This file holds the limits a level's plan must meet, checked when the level
// is normalised, so a level can't blow a drone's memory cap at load.

import type { DroneValue } from "./vm";

export const PLAN_MAX_DEPTH = 12;
/** Size limit, in characters of the plan's JSON text. */
export const PLAN_MAX_SIZE = 64 * 1024;

export class PlanError extends Error {}

function check(v: DroneValue, depth: number): void {
  if (depth > PLAN_MAX_DEPTH) throw new PlanError(`plan data nested deeper than ${PLAN_MAX_DEPTH}`);
  if (v === null || typeof v === "boolean" || typeof v === "string") return;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new PlanError("plan data: numbers must be finite");
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) check(x, depth + 1);
    return;
  }
  if (typeof v === "object") {
    for (const k of Object.keys(v)) check(v[k]!, depth + 1);
    return;
  }
  throw new PlanError(`plan data: unsupported value of type ${typeof v}`);
}

/** Throws PlanError if the plan is not plain, finite data within the limits. */
export function validatePlan(plan: DroneValue): void {
  check(plan, 0);
  const size = JSON.stringify(plan).length;
  if (size > PLAN_MAX_SIZE) throw new PlanError(`plan data too large (${size} characters of JSON, max ${PLAN_MAX_SIZE})`);
}
