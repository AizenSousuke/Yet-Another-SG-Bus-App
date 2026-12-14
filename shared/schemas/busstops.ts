import { z } from "../../Backend/node_modules/zod"; // resolution note in index.ts

// GET /api/busstops?code= -- route requires a non-empty string `code`.
export const BusStopByCodeQuerySchema = z.object({
	code: z.string().min(1),
});
export type BusStopByCodeQuery = z.infer<typeof BusStopByCodeQuerySchema>;

// GET /api/busstops/search?term= -- route requires `term` and rejects
// terms longer than 50 chars.
export const SearchBusStopsQuerySchema = z.object({
	term: z.string().min(1).max(50),
});
export type SearchBusStopsQuery = z.infer<typeof SearchBusStopsQuerySchema>;

// GET /api/busstops/nearest?latitude=&longitude=[&maxDistance=][&limit=]
// Ranges mirror the hardened route validator (lat -90..90, lng -180..180,
// maxDistance 50..100000). `limit` defaults to 20 and values > 100 are
// CLAMPED to 100 by the route (legacy behaviour, preserved here); the FE
// sends maxDistance from its expo extra config.
export const NearestBusStopsQuerySchema = z.object({
	latitude: z.coerce.number().min(-90).max(90),
	longitude: z.coerce.number().min(-180).max(180),
	maxDistance: z.coerce.number().int().min(50).max(100000).optional(),
	limit: z.coerce
		.number()
		.int()
		.min(1)
		.default(20)
		.transform((value) => Math.min(value, 100)),
});
export type NearestBusStopsQuery = z.infer<typeof NearestBusStopsQuerySchema>;

// POST /api/busstops body (admin-gated create; route converts
// Longitude/Latitude with Number() and range-checks them).
export const CreateBusStopBodySchema = z.object({
	BusStopCode: z.string().min(1),
	RoadName: z.string().min(1),
	Description: z.string().min(1),
	Longitude: z.coerce.number().min(-180).max(180),
	Latitude: z.coerce.number().min(-90).max(90),
});
export type CreateBusStopBody = z.infer<typeof CreateBusStopBodySchema>;
