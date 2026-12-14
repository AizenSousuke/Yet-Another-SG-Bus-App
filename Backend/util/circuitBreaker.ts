// Minimal hand-rolled circuit breaker for outbound upstream calls (G17).
// States: closed -> open (after `failureThreshold` consecutive failures)
// -> half-open (one probe once `resetTimeoutMs` has elapsed) -> closed on
// probe success, back to open on probe failure. While open (or while a
// half-open probe is in flight) calls fail fast with CircuitOpenError and
// the wrapped function is never invoked.

export type CircuitState = "closed" | "open" | "half-open";

export interface CircuitBreakerOptions {
	failureThreshold?: number;
	resetTimeoutMs?: number;
	now?: () => number;
}

export class CircuitOpenError extends Error {
	status = 502;
	code = "circuit_open";

	constructor(message = "Circuit breaker is open") {
		super(message);
		// ES5 transpilation breaks Error subclass prototypes; restore so
		// `instanceof CircuitOpenError` holds under the es5 target.
		Object.setPrototypeOf(this, CircuitOpenError.prototype);
		this.name = "CircuitOpenError";
	}
}

export function isCircuitOpenError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		(error as { code?: unknown }).code === "circuit_open"
	);
}

export class CircuitBreaker {
	private readonly failureThreshold: number;
	private readonly resetTimeoutMs: number;
	private readonly now: () => number;
	private state: CircuitState = "closed";
	private consecutiveFailures = 0;
	private openedAt = 0;
	private probeInFlight = false;

	constructor(options: CircuitBreakerOptions = {}) {
		this.failureThreshold = options.failureThreshold ?? 5;
		this.resetTimeoutMs = options.resetTimeoutMs ?? 30000;
		this.now = options.now ?? Date.now;
	}

	getState(): CircuitState {
		if (
			this.state === "open" &&
			this.now() - this.openedAt >= this.resetTimeoutMs
		) {
			return "half-open";
		}
		return this.state;
	}

	reset(): void {
		this.state = "closed";
		this.consecutiveFailures = 0;
		this.openedAt = 0;
		this.probeInFlight = false;
	}

	async exec<T>(fn: () => Promise<T>): Promise<T> {
		if (this.state === "open") {
			if (this.now() - this.openedAt < this.resetTimeoutMs) {
				throw new CircuitOpenError();
			}
			this.state = "half-open";
		}

		if (this.state === "half-open") {
			if (this.probeInFlight) {
				throw new CircuitOpenError();
			}
			this.probeInFlight = true;
			try {
				const result = await fn();
				this.state = "closed";
				this.consecutiveFailures = 0;
				return result;
			} catch (error) {
				this.state = "open";
				this.openedAt = this.now();
				throw error;
			} finally {
				this.probeInFlight = false;
			}
		}

		try {
			const result = await fn();
			this.consecutiveFailures = 0;
			return result;
		} catch (error) {
			this.consecutiveFailures += 1;
			if (this.consecutiveFailures >= this.failureThreshold) {
				this.state = "open";
				this.openedAt = this.now();
			}
			throw error;
		}
	}
}
