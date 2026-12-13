// Neutral Direction enum -- single source of truth for Backend and Frontend.
//
// Deliberately dependency-free (no zod import): Frontend/app/classes/Enums.ts
// re-exports this for React Native/Metro, and this repo has no workspace
// hoisting, so a zod import here would force RN bundles to resolve the
// validator runtime from inside Backend/node_modules for a two-value enum.
// The zod DirectionSchema lives in settings.ts (its first consumer) and is
// re-exported from index.ts. Values are the exact strings both sides have
// always exchanged on the wire.

export enum Direction {
	GoingOut = "GoingOut",
	GoingHome = "GoingHome",
}

export const DIRECTION_VALUES = [Direction.GoingOut, Direction.GoingHome] as const;
