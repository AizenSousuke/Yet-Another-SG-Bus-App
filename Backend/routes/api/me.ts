import express from "express";
const router = express.Router();
import authMiddleware from "../../middleware/auth";
import prisma from "../../classes/PrismaSingleton";

// G15 REST redesign: this router is mounted at /api/me and replaces the
// former settings surface (read, update-all, add/remove a bus stop,
// track/untrack a service). The old settings mount is removed in the
// same change. Handler logic (Prisma queries,
// response shapes, status codes) is carried over from settings.ts; only
// the paths/methods and the direction spelling changed:
//   direction is now "goingOut" | "goingHome" everywhere (the Prisma
//   relation names). The legacy "GoingOut" | "GoingHome" strings and the
//   boolean GoingOut flag are still accepted on input for compatibility.

type DirectionField = "goingOut" | "goingHome";

function normalizeDirection(value: unknown): DirectionField | undefined {
	if (value === "goingOut" || value === "GoingOut") {
		return "goingOut";
	}
	if (value === "goingHome" || value === "GoingHome") {
		return "goingHome";
	}
	return undefined;
}

function directionFromBody(body: any): DirectionField | undefined {
	const direction = normalizeDirection(body?.direction ?? body?.Direction);
	if (direction) {
		return direction;
	}
	if (typeof body?.GoingOut === "boolean") {
		return body.GoingOut ? "goingOut" : "goingHome";
	}
	return undefined;
}

function directionFromQuery(query: any): DirectionField | undefined {
	const direction = normalizeDirection(query?.direction ?? query?.Direction);
	if (direction) {
		return direction;
	}
	if (query?.GoingOut === "true") {
		return "goingOut";
	}
	if (query?.GoingOut === "false") {
		return "goingHome";
	}
	return undefined;
}

/**
 * Get the settings object for the authenticated user.
 * (Formerly the old settings GET)
 */
router.get("/settings", authMiddleware, async (req: any, res) => {
	try {
		const settings = await prisma.setting.findFirst({
			where: {
				userId: req.user.id
			},
			include: {
				settingsSchema: {
					include: {
						goingHome: {
							include: {
								busStop: true,
								busStopServices: {
									include: {
										busService: true
									}
								}
							}
						},
						goingOut: {
							include: {
								busStop: true,
								busStopServices: {
									include: {
										busService: true
									}
								}
							}
						}
					}
				}
			}
		});

		if (!settings) {
			return res
				.status(200)
				.json({
					settings: null,
					msg: "There are no settings for this user."
				});
		}

		return res.status(200).json({
			msg: "Successfully loaded settings",
			settings: settings,
		});
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
});

/**
 * Save everything instead of just a code.
 * Resets all bus stops data.
 * Body: { goingOut: string[], goingHome: string[] } (the legacy
 * { settings: { GoingOut, GoingHome } } shape is also accepted).
 * (Formerly the old settings update-all PUT)
 */
router.put(
	"/settings",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;

			const goingOutCodes =
				req.body?.goingOut ??
				req.body?.settings?.goingOut ??
				req.body?.settings?.GoingOut ??
				req.body?.GoingOut;
			const goingHomeCodes =
				req.body?.goingHome ??
				req.body?.settings?.goingHome ??
				req.body?.settings?.GoingHome ??
				req.body?.GoingHome;

			if (
				!Array.isArray(goingOutCodes) ||
				!Array.isArray(goingHomeCodes) ||
				!goingOutCodes.every((busStopCode: any) => typeof busStopCode === "string") ||
				!goingHomeCodes.every((busStopCode: any) => typeof busStopCode === "string")
			) {
				return res.status(400).json({ msg: "goingOut and goingHome must be arrays of bus stop codes" });
			}

			const existingSettings = await prisma.setting.upsert({
				where: { userId: userId },
				update: {
					settingsSchema: {
						update: {
							goingOut: {
								deleteMany: {}, // Remove all entries before updating (set:[] only disconnects, leaving rows that collide on BusStopSetting_busStopId_userId)
								create: goingOutCodes.map(busStopCode => ({
									busStop: {
										connect: {
											busStopCode: busStopCode
										}
									},
									userId: userId,
								}))
							},
							goingHome: {
								deleteMany: {}, // Remove all entries before updating
								create: goingHomeCodes.map(busStopCode => ({
									busStop: {
										connect: {
											busStopCode: busStopCode
										}
									},
									userId: userId,
								}))
							}
						}
					}
				},
				create: {
					userId: userId,
					settingsSchema: {
						create: {
							goingHome: {
								create: goingHomeCodes.map(busStopCode => ({
									busStop: {
										connect: {
											busStopCode: busStopCode
										}
									},
									userId: userId,
								}))
							},
							goingOut: {
								create: goingOutCodes.map(busStopCode => ({
									busStop: {
										connect: {
											busStopCode: busStopCode
										}
									},
									userId: userId,
								}))
							},
							userId: userId
						}
					}
				},
				include: {
					settingsSchema: {
						include: {
							goingHome: { include: { busStop: true } },
							goingOut: { include: { busStop: true } }
						}
					}
				}
			});

			return res.status(200).json({ msg: "Successfully updated settings.", settings: existingSettings });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

/**
 * Add one bus stop to the authenticated user's settings.
 * Body: { code, direction: "goingOut" | "goingHome" }.
 * (Formerly the old settings add PUT)
 */
router.post("/settings/bus-stops",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const code = req.body?.code;
			const directionField = directionFromBody(req.body ?? {});

			if (typeof code !== "string" || !code || !directionField) {
				return res.status(400).json({ msg: "code must be a non-empty string and direction must be goingOut or goingHome" });
			}

			// Find the bus stop matching the code
			const busStop = await prisma.busStop.findUnique({
				where: { busStopCode: code },
				select: { id: true, busStopCode: true }, // Get only the busStopCode
			});

			if (!busStop) {
				return res.status(404).json({ error: "Bus stop not found" });
			}

			const settingsData = {
				[directionField]: {
					connectOrCreate: {
						where: {
							busStopId_userId: {
								busStopId: busStop.id,
								userId: userId,
							},
						},
						create: {
							busStop: {
								connect: { busStopCode: busStop.busStopCode }
							},
							userId: userId,
						},
					}
				},
				userId: userId,
			};

			const updatedSettings = await prisma.setting.upsert({
				where: { userId },
				create: {
					userId,
					settingsSchema: {
						create: settingsData
					}
				},
				update: {
					settingsSchema: {
						upsert: {
							create: settingsData,
							update: settingsData
						}
					},
				},
				include: { settingsSchema: true },
			});

			return res.status(200).json({ msg: "Successfully updated code to settings", settings: updatedSettings });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Remove one bus stop from the authenticated user's settings.
 * (Formerly the old settings remove PUT)
 */
router.delete("/settings/bus-stops/:code",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const code = req.params.code;
			const directionField = directionFromQuery(req.query ?? {});

			if (typeof code !== "string" || !code || !directionField) {
				return res.status(400).json({ msg: "code must be a non-empty string and direction must be goingOut or goingHome" });
			}

			// Find the bus stop matching the code
			const busStop = await prisma.busStop.findUnique({
				where: { busStopCode: code },
				select: { id: true }, // Get only the ObjectId
			});

			if (!busStop) {
				return res.status(404).json({ error: "Bus stop not found" });
			}

			const updatedSettings = await prisma.setting.update({
				where: { userId },
				data: {
					settingsSchema: {
						update: {
							[directionField]: {
								deleteMany: {
									busStopId: busStop.id
								},
							},
						},
					},
				},
				include: { settingsSchema: true },
			});

			return res.status(200).json({ msg: "Successfully removed code from settings", settings: updatedSettings });
		} catch (error) {
			if ((error as any)?.code === "P2025") {
				return res.status(404).json({ msg: "Settings not found" });
			}
			return res.status(500).json({ msg: "Server error" });
		}
	});

type TrackedSyncOutcome =
	| { status: 200 }
	| { status: 404; msg: string };

/**
 * Set one service's tracked state at one saved bus stop.
 *
 * The stop must be saved in the requested direction (a BusStopSetting row
 * belongs to a single direction list). Toggling is a set-state sync: the
 * effective tracked set is computed (never-toggled stops effectively track
 * every service through the stop), the target is added/removed, and the
 * explicit BusStopService rows + trackingConfigured flag are rewritten to
 * match — so repeated track/untrack calls are idempotent 200s. Operates
 * directly on the stop's join rows, so toggling can never move the stop
 * between direction lists.
 */
async function syncTrackedService(args: {
	userId: string;
	code: string;
	directionField: DirectionField;
	serviceNo: string;
	tracked: boolean;
}): Promise<TrackedSyncOutcome> {
	const { userId, code, directionField, serviceNo, tracked } = args;

	const settings = await prisma.setting.findUnique({
		where: { userId: userId },
		include: {
			settingsSchema: {
				include: {
					[directionField]: {
						include: { busStop: true },
					},
				},
			},
		},
	});

	if (!settings) {
		return { status: 404, msg: "Settings not found" };
	}

	const busStop = await prisma.busStop.findUnique({
		where: { busStopCode: code },
	});

	if (!busStop) {
		return { status: 404, msg: "Bus stop not found" };
	}

	const directionStops: any[] =
		settings.settingsSchema?.[directionField] ?? [];
	const stopSetting = directionStops.find(s => s.busStopId === busStop.id);

	if (!stopSetting) {
		const anywhere = await prisma.busStopSetting.findUnique({
			where: {
				busStopId_userId: { busStopId: busStop.id, userId: userId },
			},
		});
		if (anywhere) {
			return {
				status: 404,
				msg: `Bus stop not found in ${directionField} settings`,
			};
		}
		return {
			status: 404,
			msg: "Bus stop setting not found. Please add the bus stop first.",
		};
	}

	const busRoute = await prisma.busRoute.findFirst({
		where: { busStopCode: code, serviceNo: serviceNo },
	});

	if (!busRoute) {
		return { status: 404, msg: "Bus route not found" };
	}

	const busService = await prisma.busService.findFirst({
		where: { serviceNo: serviceNo, direction: busRoute.direction },
	});

	if (!busService) {
		return { status: 404, msg: "Bus service not found" };
	}

	// Resolve every service serving this stop to its BusService row, so a
	// first toggle on a never-configured stop materializes the full set.
	const routesAtStop = await prisma.busRoute.findMany({
		where: { busStopCode: code },
		select: { serviceNo: true, direction: true },
	});
	const serviceIdByNo = new Map<string, string>();
	await Promise.all(
		Array.from(new Map(routesAtStop.map(r => [r.serviceNo, r.direction])).entries())
			.map(async ([routeServiceNo, routeDirection]) => {
				const row = await prisma.busService.findFirst({
					where: { serviceNo: routeServiceNo, direction: routeDirection },
					select: { id: true },
				});
				if (row) {
					serviceIdByNo.set(routeServiceNo, row.id);
				}
			})
	);

	const currentRows = await prisma.busStopService.findMany({
		where: { busStopSettingId: stopSetting.id },
		include: { busService: { select: { serviceNo: true } } },
	});

	const hasExplicit = stopSetting.trackingConfigured || currentRows.length > 0;
	const effective = new Set<string>(
		hasExplicit
			? currentRows.map(r => r.busService.serviceNo)
			: serviceIdByNo.keys()
	);
	if (tracked) {
		effective.add(serviceNo);
	} else {
		effective.delete(serviceNo);
	}

	const desiredIds = Array.from(effective)
		.map(serviceNoToTrack => serviceIdByNo.get(serviceNoToTrack))
		.filter((id): id is string => !!id);
	const currentIds = currentRows.map(r => r.busServiceId);
	const idsToDelete = currentRows
		.filter(r => !desiredIds.includes(r.busServiceId))
		.map(r => r.id);
	const idsToCreate = desiredIds.filter(id => !currentIds.includes(id));

	const operations: any[] = [];
	if (idsToDelete.length > 0) {
		operations.push(
			prisma.busStopService.deleteMany({ where: { id: { in: idsToDelete } } })
		);
	}
	if (idsToCreate.length > 0) {
		operations.push(
			prisma.busStopService.createMany({
				data: idsToCreate.map(busServiceId => ({
					busStopSettingId: stopSetting.id,
					busServiceId: busServiceId,
				})),
			})
		);
	}
	operations.push(
		prisma.busStopSetting.update({
			where: { id: stopSetting.id },
			data: { trackingConfigured: true },
		})
	);
	await prisma.$transaction(operations);

	return { status: 200 };
}

/**
 * Track a bus service at one of the authenticated user's saved bus stops.
 * Body: { code, direction: "goingOut" | "goingHome", serviceNo }.
 * (Formerly the old settings track POST)
 */
router.post("/settings/tracked-services",
	authMiddleware,
	async (req: any, res) => {
		try {
			const code = req.body?.code;
			const serviceNo = req.body?.serviceNo;
			const userId = req.user.id;
			const directionField = directionFromBody(req.body ?? {});
			if (!directionField || typeof code !== "string" || !code || typeof serviceNo !== "string" || !serviceNo) {
				return res.status(400).json({ msg: "direction, code and serviceNo are required" });
			}
			const outcome = await syncTrackedService({
				userId: userId,
				code: code,
				directionField: directionField,
				serviceNo: serviceNo,
				tracked: true,
			});
			if (outcome.status !== 200) {
				return res.status(outcome.status).json({ msg: outcome.msg });
			}
			const updatedSettings = await prisma.setting.findUnique({
				where: { userId: userId },
			});
			return res.status(200).json({
				msg: "Successfully updated tracked buses at bus stop",
				settings: updatedSettings
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Untrack a bus service at one of the authenticated user's saved bus stops.
 * Query: ?code=<busStopCode>&direction=goingOut|goingHome
 * (Formerly the old settings untrack POST)
 */
router.delete("/settings/tracked-services/:serviceNo",
	authMiddleware,
	async (req: any, res) => {
		try {
			const serviceNo = req.params.serviceNo;
			const code = req.query?.code;
			const userId = req.user.id;
			const directionField = directionFromQuery(req.query ?? {});
			if (!directionField || typeof code !== "string" || !code || typeof serviceNo !== "string" || !serviceNo) {
				return res.status(400).json({ msg: "direction, code and serviceNo are required" });
			}
			const outcome = await syncTrackedService({
				userId: userId,
				code: code,
				directionField: directionField,
				serviceNo: serviceNo,
				tracked: false,
			});
			if (outcome.status !== 200) {
				return res.status(outcome.status).json({ msg: outcome.msg });
			}
			const updatedSettings = await prisma.setting.findUnique({
				where: { userId: userId },
			});
			return res.status(200).json({
				msg: "Successfully updated untracked buses at bus stop",
				settings: updatedSettings
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Delete the authenticated user's own account (and their settings).
 * Replaces the former unauthenticated delete-by-email behaviour
 * for self-service: the target is always req.user, never a query/body
 * email. (Admin-initiated deletion is gone with that route.)
 */
router.delete("/", authMiddleware, async (req: any, res) => {
	try {
		const userId = req.user.id;
		const email = req.user.email;

		// BusStopService rows cascade from BusStopSetting; delete the
		// settings chain first (Setting.user has no cascade), then the user.
		await prisma.busStopSetting.deleteMany({
			where: {
				userId: userId
			}
		});

		await prisma.settingSchema.deleteMany({
			where: {
				userId: userId
			}
		});

		await prisma.setting.deleteMany({
			where: {
				userId: userId
			}
		});

		await prisma.user.delete({
			where: {
				id: userId
			}
		});

		// Best-effort session cleanup. req.logout() is deliberately not
		// called here: on a DB-token request Passport throws asynchronously
		// inside its session manager (session regenerate), outside any
		// try/catch. The account (and its DB token) is already gone, and
		// destroying the session below is sufficient.
		try {
			if (req.session) {
				req.session.destroy(() => {});
			}
		} catch (error) {
			// Ignore; the account is already deleted.
		}

		return res
			.status(200)
			.json({ msg: `Removed user with email: ${email}` });
	} catch (error) {
		if ((error as any)?.code === "P2025") {
			return res.status(404).json({ msg: "User not found" });
		}
		return res.status(500).json({ msg: "Server error" });
	}
});

export default router;
