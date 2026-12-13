/**
 * Shared wire-contract schemas (G12) -- the single source used by the
 * OpenAPI generator (Backend/scripts/generate-openapi.mjs), the Backend
 * settings import, the Frontend Enums re-export, and the unit tests.
 * Schemas mirror CURRENT wire formats exactly (capitalised {Email,
 * Password} bodies, {msg} responses); the Sprint-2 REST redesign (G15)
 * is out of scope.
 *
 * Zod resolution note: this repo has no Yarn workspaces/hoisting, so a
 * bare "zod" import inside shared/ resolves in NO consumer (verified
 * 2026-12-13: no ancestor node_modules of shared/ contains zod, and
 * tsc/Jest/Node all walk up from the importing file). Schema files
 * therefore import zod from the Backend copy by relative path
 * ("../../Backend/node_modules/zod"; zod is pinned in both packages).
 * direction.ts stays zod-free so React Native/Metro only ever bundles
 * the two-value enum -- see that file.
 */
export * from "./direction";
export * from "./pagination";
export * from "./auth";
export * from "./settings";
export * from "./busstops";
