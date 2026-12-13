import express from "express";
import request from "supertest";

// Hermetic config: the gitignored local Backend/config/default.json may be
// absent (fresh checkout) or non-strict-JSON (comments), either of which
// makes the real `config` package throw at import time.
jest.mock("config", () => {
	const values: Record<string, unknown> = {
		TOKEN_EXPIRY_DAYS: 1,
		jwtSecret: "test-secret",
		FRONTEND_LINK: "exp+yasgba://test",
	};
	return {
		get: (key: string) => values[key],
		FRONTEND_LINK: values.FRONTEND_LINK,
	};
});

jest.mock("../classes/PrismaSingleton", () => ({
	__esModule: true,
	default: {
		user: {
			update: jest.fn(),
			findUnique: jest.fn(),
		},
	},
}));

import prisma from "../classes/PrismaSingleton";
import authRouter, {
	consumeExchangeCode,
	exchangeCodes,
	exchangeHandler,
	getTokenExpirySeconds,
	hashExchangeCode,
	logoutHandler,
	storeExchangeCode,
} from "../routes/api/auth";

const mockUpdate = (prisma as any).user.update as jest.Mock;

function makeRes() {
	const res: any = {
		statusCode: undefined,
		body: undefined,
		status: jest.fn(function (this: any, code: number) {
			this.statusCode = code;
			return this;
		}),
		json: jest.fn(function (this: any, body: any) {
			this.body = body;
			return this;
		}),
	};
	return res;
}

beforeEach(() => {
	exchangeCodes.clear();
	jest.clearAllMocks();
	mockUpdate.mockResolvedValue({});
});

describe("one-time deep-link code exchange", () => {
	it("stores the code keyed by its SHA-256 hash, never the raw code", () => {
		const code = storeExchangeCode("stored-token");
		expect(code).toMatch(/^[0-9a-f]{64}$/);
		expect(exchangeCodes.has(code)).toBe(false);
		expect(exchangeCodes.has(hashExchangeCode(code))).toBe(true);
	});

	it("round-trips via handler once, then reuse is 401", () => {
		const code = storeExchangeCode("handler-token");

		const res1 = makeRes();
		exchangeHandler({ body: { code } }, res1);
		expect(res1.statusCode).toBe(200);
		expect(res1.body).toEqual({ token: "handler-token" });

		const res2 = makeRes();
		exchangeHandler({ body: { code } }, res2);
		expect(res2.statusCode).toBe(401);
		expect(res2.body).toEqual({ msg: "Invalid or expired code" });
	});

	it("POST /api/auth/exchange exchanges a valid code once over HTTP", async () => {
		const app = express();
		app.use(express.json());
		app.use("/api/auth", authRouter);

		const code = storeExchangeCode("route-token");

		const first = await request(app)
			.post("/api/auth/exchange")
			.send({ code });
		expect(first.status).toBe(200);
		expect(first.body).toEqual({ token: "route-token" });

		const second = await request(app)
			.post("/api/auth/exchange")
			.send({ code });
		expect(second.status).toBe(401);
		expect(second.body).toEqual({ msg: "Invalid or expired code" });
	});

	it("expired codes are rejected", () => {
		const now = Date.now();
		const code = storeExchangeCode("old-token", now - 61_000);

		expect(consumeExchangeCode(code, now)).toBeUndefined();

		const stale = storeExchangeCode("old-token-2", now - 61_000);
		const res = makeRes();
		exchangeHandler({ body: { code: stale } }, res);
		expect(res.statusCode).toBe(401);
		expect(res.body).toEqual({ msg: "Invalid or expired code" });
	});

	it("garbage, missing, and non-string codes are 401", () => {
		for (const body of [{ code: "garbage" }, {}, { code: 123 }, { code: "" }]) {
			const res = makeRes();
			exchangeHandler({ body }, res);
			expect(res.statusCode).toBe(401);
			expect(res.body).toEqual({ msg: "Invalid or expired code" });
		}
	});
});

describe("logoutHandler with Passport 0.6 callback", () => {
	it("still revokes the DB token, destroys the session, and responds when req.logout cb errors", async () => {
		const sessionDestroy = jest.fn((cb?: () => void) => cb?.());
		const req: any = {
			user: { email: "logout@example.com" },
			header: jest.fn(() => undefined),
			logout: jest.fn((cb: (err?: Error) => void) =>
				cb(new Error("logout failed"))
			),
			session: { destroy: sessionDestroy },
		};
		const res = makeRes();

		await logoutHandler(req, res);

		expect(mockUpdate).toHaveBeenCalledWith({
			where: { email: "logout@example.com" },
			data: expect.objectContaining({ token: null }),
		});
		expect(sessionDestroy).toHaveBeenCalledTimes(1);
		expect(res.statusCode).toBe(200);
		expect(res.body).toBe(true);
	});

	it("still responds when req.logout throws synchronously", async () => {
		const sessionDestroy = jest.fn((cb?: () => void) => cb?.());
		const req: any = {
			user: { email: "logout2@example.com" },
			header: jest.fn(() => undefined),
			logout: jest.fn(() => {
				throw new Error("sync logout failure");
			}),
			session: { destroy: sessionDestroy },
		};
		const res = makeRes();

		await logoutHandler(req, res);

		expect(mockUpdate).toHaveBeenCalledTimes(1);
		expect(sessionDestroy).toHaveBeenCalledTimes(1);
		expect(res.statusCode).toBe(200);
		expect(res.body).toBe(true);
	});
});

describe("getTokenExpirySeconds", () => {
	const original = process.env.TOKEN_EXPIRY_DAYS;

	afterEach(() => {
		if (original === undefined) {
			delete process.env.TOKEN_EXPIRY_DAYS;
		} else {
			process.env.TOKEN_EXPIRY_DAYS = original;
		}
	});

	it("reads TOKEN_EXPIRY_DAYS from env as days-to-seconds", () => {
		process.env.TOKEN_EXPIRY_DAYS = "2";
		expect(getTokenExpirySeconds()).toBe(172800);
	});

	it("falls back to the 1-day default for an invalid env value", () => {
		process.env.TOKEN_EXPIRY_DAYS = "not-a-number";
		// Legacy config value is 1 day where present; default is also 1 day.
		expect(getTokenExpirySeconds()).toBe(86400);
	});
});
