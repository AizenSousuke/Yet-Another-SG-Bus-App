import axios from "axios";
import Util from "./Util";
import { CircuitBreaker, isCircuitOpenError } from "./circuitBreaker";

const DEFAULT_BASE_URL = "https://datamall2.mytransport.sg/ltaodataservice";
const CACHE_TTL_MS = 15000;
const REQUEST_TIMEOUT_MS = 4000;
const PAGE_SIZE = 500;

type CacheEntry = {
	data: any;
	expiresAt: number;
};

type ErrorWithStatus = Error & { status: number; code?: string };

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<any>>();

function getBaseUrl(): string {
	const baseUrl = process.env.LTA_BASE_URL ?? DEFAULT_BASE_URL;
	return baseUrl.replace(/\/+$/, "");
}

function getAccountKey(): string | undefined {
	const candidates = [process.env.LTA_API_KEY, process.env.LTADataMallAPI];
	for (const candidate of candidates) {
		if (typeof candidate === "string" && candidate.trim()) {
			return candidate;
		}
	}
	try {
		// Lazy require: the `config` package throws at import time when
		// Backend/config is absent; the key is only needed per-request.
		const config = require("config");
		const fromConfig = config.get("LTADataMallAPI") as string | undefined;
		return typeof fromConfig === "string" && fromConfig.trim()
			? fromConfig
			: undefined;
	} catch (error) {
		return undefined;
	}
}

function toMisconfiguredError(): ErrorWithStatus {
	// Names the config fields only — never the key value.
	const err = new Error(
		"LTA API key is not configured (set LTA_API_KEY or LTADataMallAPI)"
	) as ErrorWithStatus;
	err.status = 500;
	err.code = "server_misconfigured";
	return err;
}

export function isLtaMisconfiguredError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		(error as { code?: unknown }).code === "server_misconfigured"
	);
}

function assertAccountKeyConfigured(): void {
	if (!getAccountKey()) {
		throw toMisconfiguredError();
	}
}

function buildHeaders() {
	return {
		Accept: "application/json",
		AccountKey: getAccountKey(),
	};
}

function upstreamStatus(error: any): number | undefined {
	if (!error) {
		return undefined;
	}
	if (error.response && typeof error.response.status === "number") {
		return error.response.status;
	}
	if (typeof error.status === "number") {
		return error.status;
	}
	return undefined;
}

function toUpstreamError(error: any): ErrorWithStatus {
	const err = new Error("Upstream unavailable") as ErrorWithStatus;
	err.status = upstreamStatus(error) ?? 502;
	return err;
}

// Fail-fast shape while the breaker is open: identical to the L2 upstream
// mapping (`502` + code `upstream_unavailable`, generic message) that the
// busstops/bus routes already return. No upstream detail is leaked.
function toCircuitOpenUpstreamError(): ErrorWithStatus {
	const err = new Error("Upstream unavailable") as ErrorWithStatus;
	err.status = 502;
	err.code = "upstream_unavailable";
	return err;
}

// One breaker for the single LTA upstream host, shared by the arrival
// proxy and the static-data fetchers. Misconfiguration is asserted before
// exec() (see call sites) so it never counts as an upstream failure.
export const ltaCircuitBreaker = new CircuitBreaker({
	failureThreshold: 5,
	resetTimeoutMs: 30000,
});

async function requestBusArrivals(
	busStopCode: string,
	serviceNo?: string
): Promise<any> {
	assertAccountKeyConfigured();
	const params: { [key: string]: string } = { BusStopCode: busStopCode };
	if (serviceNo) {
		params.ServiceNo = serviceNo;
	}

	let attempt = 0;
	while (true) {
		attempt += 1;
		try {
			const response = await axios.get(
				`${getBaseUrl()}/v3/BusArrival`,
				{
					headers: buildHeaders(),
					params: params,
					timeout: REQUEST_TIMEOUT_MS,
				}
			);
			return response.data;
		} catch (error) {
			const status = upstreamStatus(error);
			const retryable = status === undefined || status >= 500;
			if (attempt < 2 && retryable) {
				await Util.delay(50 + Math.random() * 100);
				continue;
			}
			throw toUpstreamError(error);
		}
	}
}

export async function getBusArrivals(
	busStopCode: string,
	serviceNo?: string
): Promise<any> {
	const key = `${busStopCode}|${serviceNo ?? ""}`;

	const cached = cache.get(key);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.data;
	}

	const pending = inFlight.get(key);
	if (pending) {
		return pending;
	}

	const promise = (async () => {
		try {
			// Checked before exec() so a missing key surfaces as
			// server_misconfigured and never trips (or is masked by) the breaker.
			assertAccountKeyConfigured();
			let data: any;
			try {
				data = await ltaCircuitBreaker.exec(() =>
					requestBusArrivals(busStopCode, serviceNo)
				);
			} catch (error) {
				if (isCircuitOpenError(error)) {
					throw toCircuitOpenUpstreamError();
				}
				throw error;
			}
			cache.set(key, { data: data, expiresAt: Date.now() + CACHE_TTL_MS });
			return data;
		} catch (error) {
			if (isLtaMisconfiguredError(error)) {
				throw error;
			}
			const stale = cache.get(key);
			if (stale) {
				return stale.data;
			}
			throw error;
		} finally {
			inFlight.delete(key);
		}
	})();

	inFlight.set(key, promise);
	return promise;
}

async function fetchAllPages(path: string): Promise<any[]> {
	// As in getBusArrivals: misconfiguration is asserted before exec() so
	// it is never counted as an upstream failure; an open breaker fails
	// fast with the upstream_unavailable shape instead of paging a down
	// upstream (seed fetch failure aborts before any write, as before).
	assertAccountKeyConfigured();
	try {
		return await ltaCircuitBreaker.exec(() => fetchAllPagesUncached(path));
	} catch (error) {
		if (isCircuitOpenError(error)) {
			throw toCircuitOpenUpstreamError();
		}
		throw error;
	}
}

async function fetchAllPagesUncached(path: string): Promise<any[]> {
	assertAccountKeyConfigured();
	const results: any[] = [];
	let skip = 0;

	while (true) {
		if (skip > 0) {
			await Util.delay(100);
		}

		const response = await axios.get(`${getBaseUrl()}${path}`, {
			headers: buildHeaders(),
			params: { $skip: skip },
			timeout: 10000,
		});

		const value = response && response.data ? response.data.value : undefined;
		if (!Array.isArray(value)) {
			throw new Error(
				`LTA response for ${path} at $skip=${skip} is missing a "value" array`
			);
		}

		results.push(...value);

		if (value.length < PAGE_SIZE) {
			break;
		}

		skip += PAGE_SIZE;
	}

	return results;
}

export async function fetchAllBusStops(): Promise<any[]> {
	return fetchAllPages("/BusStops");
}

export async function fetchAllBusServices(): Promise<any[]> {
	return fetchAllPages("/BusServices");
}

export async function fetchAllBusRoutes(): Promise<any[]> {
	return fetchAllPages("/BusRoutes");
}

export async function fetchAllPlannedBusRoutes(): Promise<any[]> {
	return fetchAllPages("/PlannedBusRoutes");
}
