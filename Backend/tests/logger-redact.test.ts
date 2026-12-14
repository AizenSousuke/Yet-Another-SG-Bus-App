import { Writable } from "stream";
import { createLogger } from "../util/logger";

function captureLogger() {
	let output = "";
	const stream = new Writable({
		write(chunk, _encoding, callback) {
			output += chunk.toString();
			callback();
		},
	});
	return {
		logger: createLogger(stream),
		output: () => output,
		lines: () =>
			output
				.trim()
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line)),
	};
}

describe("logger redaction", () => {
	it("redacts a logged {token, password, AccountKey, code} object", () => {
		const { logger, output, lines } = captureLogger();
		const secrets = {
			token: "super-secret-token",
			password: "super-secret-password",
			AccountKey: "super-secret-account-key",
			code: "super-secret-auth-code",
		};
		logger.info({ ...secrets }, "login attempt");

		const parsed = lines();
		expect(parsed).toHaveLength(1);
		expect(parsed[0].token).toBe("[Redacted]");
		expect(parsed[0].password).toBe("[Redacted]");
		expect(parsed[0].AccountKey).toBe("[Redacted]");
		expect(parsed[0].code).toBe("[Redacted]");
		for (const secret of Object.values(secrets)) {
			expect(output()).not.toContain(secret);
		}
	});

	it("redacts nested secrets at any depth and any casing, preserving other fields", () => {
		const { logger, output, lines } = captureLogger();
		logger.info(
			{
				user: { Token: "nested-token", keep: "visible" },
				deep: { deeper: { PASSWORD: "nested-password", secret: "nested-secret" } },
				busStopCode: "01012",
			},
			"nested"
		);

		const parsed = lines();
		expect(parsed[0].user.Token).toBe("[Redacted]");
		expect(parsed[0].user.keep).toBe("visible");
		expect(parsed[0].deep.deeper.PASSWORD).toBe("[Redacted]");
		expect(parsed[0].deep.deeper.secret).toBe("[Redacted]");
		// busStopCode is not an auth code and must not be censored.
		expect(parsed[0].busStopCode).toBe("01012");
		expect(output()).not.toContain("nested-token");
		expect(output()).not.toContain("nested-password");
		expect(output()).not.toContain("nested-secret");
	});

	it("redacts authorization and x-auth-token request headers", () => {
		const { logger, output, lines } = captureLogger();
		logger.info(
			{
				req: {
					headers: {
						authorization: "Bearer super-secret-bearer",
						"x-auth-token": "super-secret-x-auth-token",
						"content-type": "application/json",
					},
				},
			},
			"request"
		);

		const parsed = lines();
		expect(parsed[0].req.headers.authorization).toBe("[Redacted]");
		expect(parsed[0].req.headers["x-auth-token"]).toBe("[Redacted]");
		expect(parsed[0].req.headers["content-type"]).toBe("application/json");
		expect(output()).not.toContain("super-secret-bearer");
		expect(output()).not.toContain("super-secret-x-auth-token");
	});

	it("does not mutate the logged object", () => {
		const { logger } = captureLogger();
		const obj = { nested: { token: "original-token" } };
		logger.info(obj, "immutable");
		expect(obj.nested.token).toBe("original-token");
	});
});
