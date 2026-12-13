import axios from "axios";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Direction } from "../classes/Enums";

const api =
	(process.env as Record<string, string | undefined>).BACKEND_API ??
	Constants.expoConfig?.extra?.BACKEND_API;

// G10-FE: surface a missing BACKEND_API in dev. Log the field name
// only — never config values.
if (!api && (globalThis as any).__DEV__) {
	console.error(
		"BACKEND_API is not configured: set extra.BACKEND_API in app.config.js."
	);
}

export const TOKEN_KEY = "TOKEN";

/**
 * Token storage: expo-secure-store is the only store for new tokens.
 * getStoredToken performs a one-way legacy migration: a plaintext
 * AsyncStorage value left by older versions is moved into secure
 * storage and the plaintext copy removed.
 */
export const getStoredToken = async (): Promise<string | null> => {
	try {
		const token = await SecureStore.getItemAsync(TOKEN_KEY);
		if (token) {
			return token;
		}
	} catch {
		// Fall through to the legacy migration below.
	}
	try {
		const legacyToken = await AsyncStorage.getItem(TOKEN_KEY);
		if (!legacyToken) {
			return null;
		}
		try {
			await SecureStore.setItemAsync(TOKEN_KEY, legacyToken);
			await AsyncStorage.removeItem(TOKEN_KEY);
		} catch {
			// Migration is best-effort; the legacy value is still
			// returned for this session and retried next launch.
		}
		return legacyToken;
	} catch {
		return null;
	}
};

export const setStoredToken = async (token: string): Promise<void> => {
	// Never write the token to AsyncStorage. If secure storage is
	// unavailable this rejects so the caller can fail closed instead
	// of silently persisting a plaintext token.
	await SecureStore.setItemAsync(TOKEN_KEY, token);
	// Drop any legacy plaintext copy so it cannot go stale.
	try {
		await AsyncStorage.removeItem(TOKEN_KEY);
	} catch {
		// Best effort only; the secure-store value is authoritative.
	}
};

export const clearStoredToken = async (): Promise<void> => {
	try {
		await SecureStore.deleteItemAsync(TOKEN_KEY);
	} catch {
		// Best effort; also clear the fallback below.
	}
	try {
		await AsyncStorage.removeItem(TOKEN_KEY);
	} catch {
		// Best effort; clearing must not mask the caller's flow.
	}
};

const instance = axios.create({
	baseURL: api,
	timeout: 15000,
	headers: {
		Accept: "application/json",
		"Content-Type": "application/json",
	},
});

let interceptorsRegistered = false;

/**
 * Registers the request interceptor exactly once (idempotent).
 * The token is read from secure storage on every request; when
 * there is no token the header is removed rather than left stale.
 */
export const SetInterceptorsForAxiosInstance = async (): Promise<void> => {
	if (interceptorsRegistered) {
		return;
	}
	interceptorsRegistered = true;
	instance.interceptors.request.use(async (config) => {
		const headers: any = config.headers ?? {};
		config.headers = headers;
		try {
			const token = await getStoredToken();
			if (token) {
				if (typeof headers.set === "function") {
					headers.set("x-auth-token", token);
				} else {
					headers["x-auth-token"] = token;
				}
			} else if (typeof headers.delete === "function") {
				headers.delete("x-auth-token");
			} else {
				delete headers["x-auth-token"];
			}
		} catch {
			// Never block a request on a storage read failure.
		}
		return config;
	});
};

// Errors from every function below reject (throw) so callers can
// distinguish e.g. a 401 from a network failure; nothing is
// swallowed into a { msg } / null / undefined result.

export const GetBusRouteDataWithBusStopCode = async (busNumber: string, busStopCode: string) => {
	const response = await instance.get(
		`/busroutes/${encodeURIComponent(busNumber)}/${encodeURIComponent(busStopCode)}`
	);
	return response.data;
};

export const GetBusRouteData = async (busNumber: string) => {
	const response = await instance.get(
		`/busroutes/${encodeURIComponent(busNumber)}`
	);
	return response.data;
};

export const GetBusStop = async (code: string, signal?: AbortSignal) => {
	const response = await instance.get(
		`/busstops/${encodeURIComponent(code)}`,
		{ signal }
	);
	return response.data;
};

export const GetBusStopDetails = async (
	direction: string,
	code: string,
	signal?: AbortSignal
) => {
	const response = await instance.get(
		`/settings/busstop/details/${encodeURIComponent(direction)}/${encodeURIComponent(code)}`,
		{ signal }
	);
	return response.data;
};

export const GetBusStopByCode = async (code: string) => {
	const response = await instance.get(`/busstops`, {
		params: { code },
	});
	return response.data;
};

export const GetNearbyBusStop = async (
	longitude: number,
	latitude: number,
	maxDistance =
		(process.env as Record<string, string | undefined>)
			.MAX_DISTANCE_IN_METRES ??
		Constants.expoConfig?.extra?.MAX_DISTANCE_IN_METRES ??
		100
) => {
	if (!longitude || !latitude) {
		throw new Error("Please provide a longitude and latitude in the JSON body");
	}
	const response = await instance.get(`/busstops/nearest`, {
		params: { longitude, latitude, maxDistance },
	});
	return response.data;
};

export const SearchBusStop = async (term: string) => {
	const response = await instance.get(`/busstops/search`, {
		params: { term },
	});
	return response.data;
};

/**
 * The optional token argument is kept for caller compatibility.
 * The request interceptor is the source of truth for the
 * x-auth-token header (read from secure storage per request),
 * so the argument is not sent manually here.
 */
export const GetSettings = async (token?: string | null, signal?: AbortSignal) => {
	void token;
	const response = await instance.get(`/settings`, { signal });
	return response.data;
};

export const AddCodeToSettings = async (token: string | null, code: string, GoingOut = true) => {
	// token kept for caller compatibility; see GetSettings note.
	void token;
	const response = await instance.put(`/settings/update`, { code, GoingOut });
	return response.data;
};

export const RemoveCodeFromSettings = async (token: string | null, code: string, GoingOut = true) => {
	// token kept for caller compatibility; see GetSettings note.
	void token;
	const response = await instance.put(`/settings/remove`, { code, GoingOut });
	return response.data;
};

export const SignIn = async () => {
	const fblogin = await WebBrowser.openBrowserAsync(`${api}/auth/facebook`);
	return fblogin;
};

/**
 * Exchange a one-time sign-in code (from the FB deep link) for a
 * token. Works logged-out: no token is stored yet, so the request
 * interceptor sends no x-auth-token header. Rejects on 401/network
 * error; the axios error config contains the code — never log it.
 */
export const ExchangeAuthCode = async (code: string) => {
	const response = await instance.post(`/auth/exchange`, { code });
	const token = response.data?.token;
	if (!token) {
		throw new Error("Invalid or expired code");
	}
	return token;
};

export const TrackBusAtBusStop = async (direction: Direction | string, code: string, serviceNo: string) => {
	const response = await instance.post(`/settings/update/direction/code/track`, {
		direction,
		code,
		serviceNo,
	});
	return response.data;
};

export const UntrackBusAtBusStop = async (direction: Direction | string, code: string, serviceNo: string) => {
	const response = await instance.post(`/settings/update/direction/code/untrack`, {
		direction,
		code,
		serviceNo,
	});
	return response.data;
};

export const LogOut = async () => {
	try {
		const result = await instance.get(`/auth/logout`);
		// returns true if logged out successfully
		return result.data;
	} finally {
		await clearStoredToken();
	}
};

/**
 * The optional token argument is kept for caller compatibility:
 * when no token is provided the token is reported expired
 * (fail-closed) without making a request, and otherwise the
 * request relies on the interceptor-supplied header rather
 * than on any shared/mutable header state.
 */
export const CheckTokenExpiry = async (token?: string | null) => {
	if (!token) {
		return { msg: "Token was not provided.", expired: true };
	}
	const result = await instance.get(`/auth/checkTokenExpiry`);
	return result.data;
};

export default {
	GetBusRouteDataWithBusStopCode,
	GetBusRouteData,
	GetBusStop,
	GetBusStopDetails,
	GetBusStopByCode,
	GetNearbyBusStop,
	SearchBusStop,
	GetSettings,
	AddCodeToSettings,
	RemoveCodeFromSettings,
	SignIn,
	ExchangeAuthCode,
	TrackBusAtBusStop,
	UntrackBusAtBusStop,
	LogOut,
	CheckTokenExpiry,
	SetInterceptorsForAxiosInstance,
	TOKEN_KEY,
	getStoredToken,
	setStoredToken,
	clearStoredToken,
};
