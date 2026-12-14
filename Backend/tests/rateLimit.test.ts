import express from "express";
import request from "supertest";
import { createApiLimiters } from "../util/rateLimit";

function makeApp(readLimit = 5, writeLimit = 3) {
	const app = express();
	const [readLimiter, writeLimiter] = createApiLimiters({
		readLimit,
		writeLimit,
		windowMs: 60_000,
	});
	app.use("/api", readLimiter, writeLimiter);
	app.get("/api/thing", (_req, res) => res.json({ ok: true }));
	app.post("/api/thing", (_req, res) => res.json({ ok: true }));
	return app;
}

describe("API rate limiters", () => {
	it("limits reads at the read limit", async () => {
		const app = makeApp(5, 3);
		for (let i = 0; i < 5; i++) {
			const res = await request(app).get("/api/thing");
			expect(res.status).toBe(200);
		}
		const over = await request(app).get("/api/thing");
		expect(over.status).toBe(429);
	});

	it("limits writes at the write limit", async () => {
		const app = makeApp(5, 3);
		for (let i = 0; i < 3; i++) {
			const res = await request(app).post("/api/thing").send({});
			expect(res.status).toBe(200);
		}
		const over = await request(app).post("/api/thing").send({});
		expect(over.status).toBe(429);
	});

	it("reads do not consume the write budget", async () => {
		const app = makeApp(100, 3);
		for (let i = 0; i < 20; i++) {
			const res = await request(app).get("/api/thing");
			expect(res.status).toBe(200);
		}
		for (let i = 0; i < 3; i++) {
			const res = await request(app).post("/api/thing").send({});
			expect(res.status).toBe(200);
		}
		const over = await request(app).post("/api/thing").send({});
		expect(over.status).toBe(429);
	});

	it("writes do not consume the read budget", async () => {
		const app = makeApp(5, 100);
		for (let i = 0; i < 10; i++) {
			const res = await request(app).post("/api/thing").send({});
			expect(res.status).toBe(200);
		}
		for (let i = 0; i < 5; i++) {
			const res = await request(app).get("/api/thing");
			expect(res.status).toBe(200);
		}
		const over = await request(app).get("/api/thing");
		expect(over.status).toBe(429);
	});
});
