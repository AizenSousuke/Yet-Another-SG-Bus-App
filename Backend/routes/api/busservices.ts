const express = require("express");
const { CatchError } = require("../../util/ErrorUtil").default;
const router = express.Router();
import prisma from "../../classes/PrismaSingleton";

router.get("/", async (req, res) => {
	try {
		const services = await prisma.busService.findMany({});
		if (!services) {
			return res.status(404).json({ msg: "No bus services found" });
		}

		return res.status(200).json({ services: services });
	} catch (error) {
		CatchError(error, res);
	}
});

export default router;
