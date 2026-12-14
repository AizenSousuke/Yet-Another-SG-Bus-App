import {
	CircuitBreaker,
	CircuitOpenError,
	isCircuitOpenError,
} from "../util/circuitBreaker";

function fakeClock(start = 1_000_000) {
	let now = start;
	return {
		now: () => now,
		advance: (ms: number) => {
			now += ms;
		},
	};
}

const succeed = async () => "ok";
const fail = async () => {
	throw new Error("upstream boom");
};

describe("CircuitBreaker", () => {
	it("closes -> open after threshold consecutive failures, then fails fast without calling fn", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 3,
			resetTimeoutMs: 30000,
			now: clock.now,
		});
		const fn = jest.fn(fail);

		for (let i = 0; i < 3; i += 1) {
			await expect(breaker.exec(fn)).rejects.toThrow("upstream boom");
		}
		expect(breaker.getState()).toBe("open");
		expect(fn).toHaveBeenCalledTimes(3);

		// Fail-fast while open: wrapped fn is not invoked again.
		let caught: any;
		try {
			await breaker.exec(fn);
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(CircuitOpenError);
		expect(isCircuitOpenError(caught)).toBe(true);
		expect(caught).toMatchObject({ status: 502, code: "circuit_open" });
		expect(fn).toHaveBeenCalledTimes(3);
	});

	it("a success in closed state resets the consecutive-failure count", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 3,
			resetTimeoutMs: 30000,
			now: clock.now,
		});

		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		await expect(breaker.exec(succeed)).resolves.toBe("ok");
		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");

		expect(breaker.getState()).toBe("closed");
	});

	it("half-open: a succeeding probe after the reset timeout closes the breaker", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 2,
			resetTimeoutMs: 30000,
			now: clock.now,
		});

		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		expect(breaker.getState()).toBe("open");

		// Still inside the reset timeout: fail fast.
		clock.advance(29999);
		await expect(breaker.exec(succeed)).rejects.toBeInstanceOf(
			CircuitOpenError
		);

		// Timeout elapsed: probe runs and succeeds -> closed again.
		clock.advance(1);
		expect(breaker.getState()).toBe("half-open");
		await expect(breaker.exec(succeed)).resolves.toBe("ok");
		expect(breaker.getState()).toBe("closed");

		// Normal traffic flows again.
		await expect(breaker.exec(succeed)).resolves.toBe("ok");
	});

	it("half-open: a failing probe re-opens the breaker and restarts the timeout", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 1,
			resetTimeoutMs: 10000,
			now: clock.now,
		});

		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		expect(breaker.getState()).toBe("open");

		clock.advance(10000);
		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		expect(breaker.getState()).toBe("open");

		// Re-opened at the probe time, so another full timeout must elapse.
		clock.advance(9999);
		await expect(breaker.exec(succeed)).rejects.toBeInstanceOf(
			CircuitOpenError
		);
		clock.advance(1);
		await expect(breaker.exec(succeed)).resolves.toBe("ok");
		expect(breaker.getState()).toBe("closed");
	});

	it("half-open allows exactly one probe; concurrent calls fail fast", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 1,
			resetTimeoutMs: 10000,
			now: clock.now,
		});

		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		clock.advance(10000);

		let releaseProbe: (value: string) => void = () => undefined;
		const probe = () =>
			new Promise<string>((resolve) => {
				releaseProbe = resolve;
			});
		const probePromise = breaker.exec(probe);

		await expect(breaker.exec(succeed)).rejects.toBeInstanceOf(
			CircuitOpenError
		);

		releaseProbe("recovered");
		await expect(probePromise).resolves.toBe("recovered");
		expect(breaker.getState()).toBe("closed");
	});

	it("reset() returns an open breaker to closed", async () => {
		const clock = fakeClock();
		const breaker = new CircuitBreaker({
			failureThreshold: 1,
			resetTimeoutMs: 60000,
			now: clock.now,
		});

		await expect(breaker.exec(fail)).rejects.toThrow("upstream boom");
		expect(breaker.getState()).toBe("open");

		breaker.reset();
		expect(breaker.getState()).toBe("closed");
		await expect(breaker.exec(succeed)).resolves.toBe("ok");
	});
});
