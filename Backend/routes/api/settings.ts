import express from "express";
const router = express.Router();
import authMiddleware from "../../middleware/auth";
import { IBusStopBuses } from '../../models/BusStopBuses';
import prisma from "../../classes/PrismaSingleton";
import { sendError, sendList } from "../../util/envelope";
import { parsePagination, prismaPagination } from "../../util/pagination";

// Shared Direction enum (G12): the single definition lives in
// shared/schemas/direction.ts and is mirrored to the FE via
// Frontend/app/classes/Enums.ts. Values are the same "GoingOut"/"GoingHome"
// strings the FE has always sent.
import { Direction } from "../../../shared/schemas/direction";

// Whitelist mapping from a validated Direction value to the Prisma relation
// field name. Never use a user-supplied string directly as an include/update key.
const DIRECTION_FIELD = {
	GoingOut: "goingOut",
	GoingHome: "goingHome",
} as const;

// Whitelisted sort fields for the details endpoint's busRoutes page (G11).
const BUS_ROUTE_SORT_FIELDS = [
	"serviceNo",
	"busStopCode",
	"stopSequence",
	"distance",
	"direction",
	"operator",
] as const;

/**
 * Get the settings object
 */
router.get("/", authMiddleware, async (req: any, res) => {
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
 */
router.put(
	"/update/all",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;

			const goingOutCodes = req.body?.settings?.GoingOut;
			const goingHomeCodes = req.body?.settings?.GoingHome;

			if (
				!Array.isArray(goingOutCodes) ||
				!Array.isArray(goingHomeCodes) ||
				!goingOutCodes.every((busStopCode: any) => typeof busStopCode === "string") ||
				!goingHomeCodes.every((busStopCode: any) => typeof busStopCode === "string")
			) {
				return res.status(400).json({ msg: "GoingOut and GoingHome must be arrays of bus stop codes" });
			}

			const existingSettings = await prisma.setting.upsert({
				where: { userId: userId },
				update: {
					settingsSchema: {
						update: {
							goingOut: {
								set: [], // Remove all entries before updating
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
								set: [], // Remove all entries before updating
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

			return res.status(200).json({ msg: "Successfully updated settings." });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

/**
 * Update settings based on code and Going out prop
 */
router.put("/update",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const { code, GoingOut } = req.body ?? {};

			if (typeof code !== "string" || !code || typeof GoingOut !== "boolean") {
				return res.status(400).json({ msg: "code must be a non-empty string and GoingOut must be a boolean" });
			}

			// Find the bus stop matching the code
			const busStop = await prisma.busStop.findUnique({
				where: { busStopCode: code },
				select: { id: true, busStopCode: true }, // Get only the busStopCode
			});

			if (!busStop) {
				return res.status(404).json({ error: "Bus stop not found" });
			}

			const out = {
				goingOut: {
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

			const home = {
				goingHome: {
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
							userId: userId
						}
					}
				},
				userId: userId
			};

			var updatedSettings;

			if (GoingOut) {
				updatedSettings = await prisma.setting.upsert({
					where: { userId },
					create: {
						userId,
						settingsSchema: {
							create: out
						}
					},
					update: {
						settingsSchema: {
							upsert: {
								create: out,
								update: out
							}
						},
					},
					include: { settingsSchema: true },
				});
			} else {
				updatedSettings = await prisma.setting.upsert({
					where: { userId },
					create: {
						userId,
						settingsSchema: {
							create: home
						}
					},
					update: {
						settingsSchema: {
							upsert: {
								create: home,
								update: home
							}
						},
					},
					include: { settingsSchema: true },
				});
			}

			return res.status(200).json({ msg: "Successfully updated code to settings", settings: updatedSettings });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Remove code from settings depending on GoingOut prop
 */
router.put("/remove",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const { code, GoingOut } = req.body ?? {};

			if (typeof code !== "string" || !code || typeof GoingOut !== "boolean") {
				return res.status(400).json({ msg: "code must be a non-empty string and GoingOut must be a boolean" });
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
							[GoingOut ? "goingOut" : "goingHome"]: {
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
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Delete the entire settings for the user
 * */
router.delete("/delete",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;

			const settingsExists = await prisma.setting.findUnique({
				where: {
					userId: userId
				}
			});

			if (!settingsExists) {
				return res.status(404).json({ msg: "Settings not found" });
			}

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

			return res.status(200).json({ msg: "Successfully deleted settings", settings: null });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Get the buses tracked for a certain bus stop
 * TODO:
 */
router.get("/busStop/details/:direction/:code",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const { direction, code } = req.params;

			if (direction !== Direction.GoingOut && direction !== Direction.GoingHome) {
				return res.status(400).json({ msg: "Invalid direction" });
			}

			if (!code) {
				return res.status(400).json({ msg: "Please provide a bus stop code" });
			}

			const parsed = parsePagination(req.query, BUS_ROUTE_SORT_FIELDS, "serviceNo");
			if (parsed.error || !parsed.pagination) {
				return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
			}
			const pagination = parsed.pagination;

			const details = await prisma.setting.findFirst({
				where: {
					userId: userId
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

			// Will get bus stop buses and the settings data and massage them to show the correct buses that are tracked.
			const busRouteWhere = { busStopCode: code };
			const [busStopBuses, busRouteTotal] = await Promise.all([
				prisma.busRoute.findMany({
					where: busRouteWhere,
					...prismaPagination(pagination),
				}),
				prisma.busRoute.count({ where: busRouteWhere }),
			]);

			const trackedBuses = details?.settingsSchema ?
				direction == Direction.GoingOut ?
					details.settingsSchema?.goingOut :
					details.settingsSchema?.goingHome :
				[];

			const trackedServiceNos = trackedBuses.flatMap(s => s.busStopServices.map(b => b.busService.serviceNo));

			// Get the bus service number from the settings
			const data: IBusStopBuses[] = busStopBuses.map(src => ({
				busStopCode: src.busStopCode,
				busService: src.serviceNo,
				tracked: details == null ? true : trackedServiceNos.includes(src.serviceNo)
			}));

			return sendList(res, "data", data, busRouteTotal, pagination, {
				msg: details == null ? "All buses shown" : "Some busses is shown",
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

/**
 * Track buses for bus stop
 */
router.post("/update/direction/code/track",
	authMiddleware,
	async (req: any, res) => {
		try {
		const { code, direction, serviceNo } = req.body ?? {};
		const userId = req.user.id;
		const directionField = typeof direction === "string" && Object.prototype.hasOwnProperty.call(DIRECTION_FIELD, direction) ? DIRECTION_FIELD[direction as keyof typeof DIRECTION_FIELD] : undefined;
		if (!directionField || typeof code !== "string" || !code || typeof serviceNo !== "string" || !serviceNo) {
			return res.status(400).json({ msg: "direction, code and serviceNo are required" });
		}
		const settings = await prisma.setting.findUnique({
			where: {
				userId: userId
			},
			include: {
				settingsSchema: {
					include: {
						[directionField]: {
							include: {
								busStop: true
							}
						}
					}
				}
			}
		});

		if (!settings) {
			return res.status(404).json({ msg: "Settings not found" });
		}

		const busStop = await prisma.busStop.findUnique({
			where: {
				busStopCode: code
			}
		});

		if (!busStop) {
			return res.status(404).json({ msg: "Bus stop not found" });
		}

		const busStopSetting = await prisma.busStopSetting.findUnique({
			where: {
				busStopId_userId: {
					busStopId: busStop.id,
					userId: userId
				}
			},
			include: {
				busStopServices: {
					include: {
						busService: true
					}
				}
			}
		});

		if (!busStopSetting) {
			return res.status(404).json({ msg: "Bus stop setting not found. Please add the bus stop first." });
		}

		const busRoute = await prisma.busRoute.findFirst({
			where: {
				busStopCode: code,
				serviceNo: serviceNo
			}
		});

		if (!busRoute) {
			return res.status(404).json({ msg: "Bus route not found" });
		}

		const busService = await prisma.busService.findFirst({
			where: {
				serviceNo: serviceNo,
				direction: busRoute.direction
			}
		});

		if (!busService) {
			return res.status(404).json({ msg: "Bus service not found" });
		}

		const existingBusStopService = await prisma.busStopService.findUnique({
			where: {
				busStopSettingId_busServiceId: {
					busStopSettingId: busStopSetting.id,
					busServiceId: busService.id,
				},
			},
		});

		var updatedSettings;

		updatedSettings = await prisma.setting.update({
				where: {
					userId: userId
				},
				data: {
					settingsSchema: {
						update: {
							[directionField]: {
								upsert: {
									where: {
										busStopId_userId: {
											busStopId: busStop.id,
											userId: userId,
										},
									},
									create: {
										userId: userId,
										busStop: {
											connect: {
												busStopCode: code,
											},
										},
										busStopServices: {
											create: {
												busService: {
													connect: {
														id: busService.id
													}
												}
											}
										},
									},
									update: {
										busStopServices: {
											...(existingBusStopService
												? { connect: { id: existingBusStopService.id } } // Avoid duplicate
												: {
													create: {
														busService: { connect: { id: busService.id } },
													},
												}),
										},
										busStop: {
											connect: {
												busStopCode: code,
											},
										},
									}
								}
							}
						}
					}
				}
			});

		return res
			.status(200)
			.json({
				msg: "Successfully updated tracked buses at bus stop",
				settings: updatedSettings
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});

/**
 * Untrack buses for bus stop
 */
router.post("/update/direction/code/untrack",
	authMiddleware,
	async (req: any, res) => {
		try {
		const { code, direction, serviceNo } = req.body ?? {};
		const userId = req.user.id;
		const directionField = typeof direction === "string" && Object.prototype.hasOwnProperty.call(DIRECTION_FIELD, direction) ? DIRECTION_FIELD[direction as keyof typeof DIRECTION_FIELD] : undefined;
		if (!directionField || typeof code !== "string" || !code || typeof serviceNo !== "string" || !serviceNo) {
			return res.status(400).json({ msg: "direction, code and serviceNo are required" });
		}
		const settings = await prisma.setting.findUnique({
			where: {
				userId: userId
			},
			include: {
				settingsSchema: {
					include: {
						[directionField]: {
							include: {
								busStop: true
							}
						}
					}
				}
			}
		});

		if (!settings) {
			return res.status(404).json({ msg: "Settings not found" });
		}

		const busStop = await prisma.busStop.findUnique({
			where: {
				busStopCode: code
			}
		});

		if (!busStop) {
			return res.status(404).json({ msg: "Bus stop not found" });
		}

		const busStopSetting = await prisma.busStopSetting.findUnique({
			where: {
				busStopId_userId: {
					busStopId: busStop.id,
					userId: userId
				}
			},
			include: {
				busStopServices: {
					include: {
						busService: true
					}
				}
			}
		});

		if (!busStopSetting) {
			return res.status(404).json({ msg: "Bus stop setting not found. Please add the bus stop first." });
		}

		const busRoute = await prisma.busRoute.findFirst({
			where: {
				busStopCode: code,
				serviceNo: serviceNo
			}
		});

		if (!busRoute) {
			return res.status(404).json({ msg: "Bus route not found" });
		}

		const busService = await prisma.busService.findFirst({
			where: {
				serviceNo: serviceNo,
				direction: busRoute.direction
			}
		});

		if (!busService) {
			return res.status(404).json({ msg: "Bus service not found" });
		}

		const existingBusStopService = await prisma.busStopService.findUnique({
			where: {
				busStopSettingId_busServiceId: {
					busStopSettingId: busStopSetting.id,
					busServiceId: busService.id,
				},
			},
		});

		var updatedSettings;

		if (!existingBusStopService) {
			return res.status(404).json({ msg: "Bus service might already have been untracked" });
		}

		updatedSettings = await prisma.setting.update({
				where: {
					userId: userId
				},
				data: {
					settingsSchema: {
						update: {
							[directionField]: {
								update: {
									where: {
										busStopId_userId: {
											busStopId: busStop.id,
											userId: userId,
										},
									},
									data: {
										busStopServices: {
											delete: {
												id: existingBusStopService.id
											}
										}
									}
								}
							}
						}
					}
				}
			});

		return res
			.status(200)
			.json({
				msg: "Successfully updated untracked buses at bus stop",
				settings: updatedSettings
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	});
export default router;
