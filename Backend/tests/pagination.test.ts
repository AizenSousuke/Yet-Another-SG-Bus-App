import {
	parsePagination,
	prismaPagination,
} from "../util/pagination";
import { sendError, sendList } from "../util/envelope";

const ALLOWED_SORTS = ["distance", "serviceNo", "busStopCode"] as const;

function mockRes(requestId = "req-test-id") {
	const res: any = {
		locals: { requestId },
		statusCode: undefined,
		body: undefined,
		status(code: number) {
			this.statusCode = code;
			return this;
		},
		json(payload: unknown) {
			this.body = payload;
			return this;
		},
	};
	return res;
}

describe("parsePagination", () => {
	it("defaults limit=100, offset=0, default sort, order=asc", () => {
		const result = parsePagination({}, ALLOWED_SORTS, "distance");
		expect(result.error).toBeNull();
		expect(result.pagination).toEqual({
			limit: 100,
			offset: 0,
			sort: "distance",
			order: "asc",
		});
	});

	it("clamps limit above 100 down to 100 and below 1 up to 1", () => {
		expect(parsePagination({ limit: "500" }, ALLOWED_SORTS).pagination).toMatchObject({
			limit: 100,
		});
		expect(parsePagination({ limit: "0" }, ALLOWED_SORTS).pagination).toMatchObject({
			limit: 1,
		});
	});

	it("rejects a non-numeric limit (caller maps error to 400)", () => {
		const result = parsePagination({ limit: "abc" }, ALLOWED_SORTS);
		expect(result.pagination).toBeNull();
		expect(result.error).toMatch(/limit/);
	});

	it("rejects a negative or non-numeric offset", () => {
		expect(parsePagination({ offset: "-1" }, ALLOWED_SORTS).error).not.toBeNull();
		expect(parsePagination({ offset: "x" }, ALLOWED_SORTS).error).not.toBeNull();
	});

	it("accepts only whitelisted sort fields", () => {
		expect(
			parsePagination({ sort: "serviceNo" }, ALLOWED_SORTS, "distance").pagination
		).toMatchObject({ sort: "serviceNo" });
		const rejected = parsePagination(
			{ sort: "password" },
			ALLOWED_SORTS,
			"distance"
		);
		expect(rejected.pagination).toBeNull();
		expect(rejected.error).toMatch(/sort/);
	});

	it("defaults sort to null when no default is given and none requested", () => {
		expect(parsePagination({}, ALLOWED_SORTS).pagination).toMatchObject({
			sort: null,
		});
	});

	it("accepts order=asc|desc case-insensitively and rejects others", () => {
		expect(parsePagination({ order: "DESC" }, ALLOWED_SORTS).pagination).toMatchObject({
			order: "desc",
		});
		expect(parsePagination({ order: "sideways" }, ALLOWED_SORTS).error).not.toBeNull();
	});

	it("rejects repeated (array) params", () => {
		expect(parsePagination({ limit: ["10", "20"] }, ALLOWED_SORTS).error).not.toBeNull();
	});

	it("builds a Prisma take/skip/orderBy fragment from the validated sort", () => {
		expect(
			prismaPagination({
				limit: 10,
				offset: 20,
				sort: "distance",
				order: "desc",
			})
		).toEqual({ take: 10, skip: 20, orderBy: { distance: "desc" } });
		expect(
			prismaPagination({ limit: 100, offset: 0, sort: null, order: "asc" })
		).toEqual({ take: 100, skip: 0 });
	});
});

describe("envelope helpers", () => {
	it("sendError keeps msg and adds error{code,message} + requestId", () => {
		const res = mockRes();
		sendError(res, 400, "invalid_pagination", "limit must be a number");
		expect(res.statusCode).toBe(400);
		expect(res.body).toEqual({
			msg: "limit must be a number",
			error: { code: "invalid_pagination", message: "limit must be a number" },
			requestId: "req-test-id",
		});
	});

	it("sendList keeps the payload key and adds total/pagination/error/requestId", () => {
		const res = mockRes();
		sendList(
			res,
			"services",
			[{ serviceNo: "10" }],
			42,
			{ limit: 100, offset: 0, sort: "serviceNo", order: "asc" },
			{ msg: "Successfully got the user" }
		);
		expect(res.statusCode).toBe(200);
		expect(res.body).toEqual({
			services: [{ serviceNo: "10" }],
			total: 42,
			pagination: { limit: 100, offset: 0, sort: "serviceNo", order: "asc" },
			error: null,
			requestId: "req-test-id",
			msg: "Successfully got the user",
		});
	});

	it("sendList returns 200 with an empty array and total 0 (no dead 404)", () => {
		const res = mockRes();
		sendList(res, "users", [], 0, {
			limit: 100,
			offset: 0,
			sort: "createdAt",
			order: "asc",
		});
		expect(res.statusCode).toBe(200);
		expect(res.body.users).toEqual([]);
		expect(res.body.total).toBe(0);
	});
});
