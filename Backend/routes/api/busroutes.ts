import express from "express";
const router = express.Router();
const { CatchError } = require("../../util/ErrorUtil").default;
import prisma from "../../classes/PrismaSingleton";

router.get("/:serviceNo/:busStopCode", async (req: any, res) => {
	try {
		if (!req.params.serviceNo || !req.params.busStopCode) {
			return res
				.status(422)
				.json({ msg: "No serviceNo nor busStopCode param provided" });
		}

		console.log("Bus Stop Code: " + req.params.busStopCode);

		const routes = await prisma.busRoute.findMany({
			where: {
				serviceNo: req.params.serviceNo,
				busStopCode: req.params.busStopCode
			},
			orderBy: {
				distance: "asc"
			}
		});

		if (!routes) {
			return res
				.status(404)
				.json({ msg: "No routes or information provided" });
		}

		return res.status(200).json({
			routes: routes
		})
	} catch (error) {
		CatchError(error, res);
	}
});

/**
 * Get all the routes
 */
router.get("/:serviceNo", async (req: any, res) => {
	try {
		if (!req.params.serviceNo) {
			return res.status(422).json({ msg: "No serviceNo param provided" });
		}

		const routes = await prisma.busRoute.findMany({
			where: {
				serviceNo: req.params.serviceNo
			},
			orderBy: {
				distance: "asc"
			},
			include: {
				busStop: { select: { description: true } }
			}
		});

		if (!routes) {
			return res.status(404).json({ msg: "No routes provided" });
		}

		return res.status(200).json({ routes: routes });
	} catch (error) {
		CatchError(error, res);
	}
});

router.get("/", async (req: any, res) => {
	try {
		const routes = await prisma.busRoute.findMany({});
		if (!routes) {
			return res.status(404).json({ msg: "No routes provided" });
		}

		return res.status(200).json({ routes: routes });
	} catch (error) {
		CatchError(error, res);
	}
});

/**
 * Bus Routes
 */
export default router;
