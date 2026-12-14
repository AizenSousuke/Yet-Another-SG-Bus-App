import { z } from "../../Backend/node_modules/zod"; // resolution note in index.ts
import { DIRECTION_VALUES } from "./direction";

/** Zod schema for the shared Direction enum (see direction.ts). */
export const DirectionSchema = z.enum(DIRECTION_VALUES);
export type DirectionValue = z.infer<typeof DirectionSchema>;

// PUT /api/settings/update and PUT /api/settings/remove share this wire
// shape (route requires non-empty string `code`, boolean `GoingOut`).
export const UpdateSettingsBodySchema = z.object({
	code: z.string().min(1),
	GoingOut: z.boolean(),
});
export type UpdateSettingsBody = z.infer<typeof UpdateSettingsBodySchema>;

export const RemoveSettingsBodySchema = UpdateSettingsBodySchema;
export type RemoveSettingsBody = UpdateSettingsBody;

// POST /api/settings/update/direction/code/track and .../untrack bodies
// (route requires direction in DIRECTION_FIELD, non-empty code/serviceNo).
export const TrackBusBodySchema = z.object({
	direction: DirectionSchema,
	code: z.string().min(1),
	serviceNo: z.string().min(1),
});
export type TrackBusBody = z.infer<typeof TrackBusBodySchema>;

export const UntrackBusBodySchema = TrackBusBodySchema;
export type UntrackBusBody = TrackBusBody;

// PUT /api/settings/update/all body: { settings: { GoingOut: string[],
// GoingHome: string[] } } (route requires both arrays of bus stop codes).
export const UpdateAllBodySchema = z.object({
	settings: z.object({
		GoingOut: z.array(z.string()),
		GoingHome: z.array(z.string()),
	}),
});
export type UpdateAllBody = z.infer<typeof UpdateAllBodySchema>;
