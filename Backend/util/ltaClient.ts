import axios from "axios";
import Util from "./Util";

const DEFAULT_BASE_URL = "https://datamall2.mytransport.sg/ltaodataservice";
const CACHE_TTL_MS = 15000;
const REQUEST_TIMEOUT_MS = 4000;
const PAGE_SIZE = 500;

type CacheEntry = {
	data: any;
	expiresAt: number;
};

type ErrorWithStatus = Error & { status: number };

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<any>>();

function getBaseUrl(): string {
	const baseUrl = process.env.LTA_BASE_URL ?? DEFAULT_BASE_URL;
	return baseUrl.replace(/\/+$/, "");
}

function getAccountKey(): string | undefined {
	const fromEnv = process.env.LTA_API_KEY ?? process.env.LTADataMallAPI;
	if (fromEnv !== undefined && fromEnv !== null) {
		return fromEnv;
	}
	try {
		// Lazy require: the `config` package throws at import time when
		// Backend/config is absent; the key is only needed per-request.
		const config = require("config");
		return config.get("LTADataMallAPI") as string | undefined;
	} catch (error) {
		return undefined;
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

async function requestBusArrivals(
	busStopCode: string,
	serviceNo?: string
): Promise<any> {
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
			const data = await requestBusArrivals(busStopCode, serviceNo);
			cache.set(key, { data: data, expiresAt: Date.now() + CACHE_TTL_MS });
			return data;
		} catch (error) {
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
