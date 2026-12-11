// Programmatic entry point.
export { adapters } from './adapters/index.js';
export { executePlan } from './apply.js';
export { prepare, run } from './cli.js';
export { renderDoctor, runDoctor } from './doctor.js';
export { buildPlan } from './plan.js';
export { loadRoles, parseRole } from './roles.js';
export { EFFORTS, TIERS, mergeSettings, resolveEffort, resolveModel, validateSettings } from './tiers.js';
