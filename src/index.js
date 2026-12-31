// Programmatic entry point.
export { adapters } from './adapters/index.js';
export { executePlan } from './apply.js';
export { prepare, run } from './cli.js';
export { auditCrossLabReviewer, findExecutables, renderCrossLabSection, resolveCrossLabReviewer } from './cross-lab.js';
export { renderDoctor, runDoctor } from './doctor.js';
export { buildPlan } from './plan.js';
export { loadRoles, parseRole } from './roles.js';
export { loadCatalog, resolveSource, sourceDigest } from './source.js';
export {
  DEFAULT_DELIVERY, DELIVERY_DEFAULT_METHODS, DELIVERY_FIXED_METHODS, EFFORTS, TIERS,
  mergeSettings, resolveDeliverySettings, resolveEffort, resolveModel, validateSettings,
} from './tiers.js';
