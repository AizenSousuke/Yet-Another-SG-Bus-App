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

/**
 * G15: direction is "goingOut" | "goingHome" on the wire. Callers may
 * still pass the legacy "GoingOut" | "GoingHome" enum strings.
 */
const toApiDirection = (direction: Direction | string): string => {
	if (direction === (Direction.GoingOut as string) || direction === "GoingOut") {
		return "goingOut";
	}
	if (direction === (Direction.GoingHome as string) || direction === "GoingHome") {
		return "goingHome";
	}
	return direction;
};

/**
 * Live arrivals for one bus stop, optionally filtered to one service.
 * (Replaces the former busstops proxy GET by code.)
 */
export const GetBusStopArrivals = async (code: string, signal?: AbortSignal, serviceNo?: string) => {
	const response = await instance.get(
		`/bus-stops/${encodeURIComponent(code)}/arrivals`,
		{ signal, params: serviceNo ? { serviceNo } : undefined }
	);
	return response.data;
};

/** Backward-compatible alias for GetBusStopArrivals. */
export const GetBusStop = GetBusStopArrivals;

/**
 * Tracked-services flags for one bus stop in the signed-in user's
 * settings. (Replaces the former settings busStop/details GET.)
 */
export const GetTrackedServices = async (
	code: string,
	direction: Direction | string,
	signal?: AbortSignal
) => {
	const response = await instance.get(
		`/bus-stops/${encodeURIComponent(code)}/tracked-services`,
		{ signal, params: { direction: toApiDirection(direction) } }
	);
	return response.data;
};

/** Backward-compatible alias: argument order was (direction, code). */
export const GetBusStopDetails = async (
	direction: string,
	code: string,
	signal?: AbortSignal
) => GetTrackedServices(code, direction, signal);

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
	const response = await instance.get(`/me/settings`, { signal });
	return response.data;
};

/**
 * Replace the whole settings lists. Body uses the new wire names:
 * { goingOut: string[], goingHome: string[] } (bus stop codes).
 */
export const UpdateSettings = async (goingOut: string[], goingHome: string[]) => {
	const response = await instance.put(`/me/settings`, { goingOut, goingHome });
	return response.data;
};

export const AddCodeToSettings = async (token: string | null, code: string, GoingOut = true) => {
	// token kept for caller compatibility; see GetSettings note.
	void token;
	const response = await instance.post(`/me/settings/bus-stops`, {
		code,
		direction: GoingOut ? "goingOut" : "goingHome",
	});
	return response.data;
};

export const RemoveCodeFromSettings = async (token: string | null, code: string, GoingOut = true) => {
	// token kept for caller compatibility; see GetSettings note.
	void token;
	const response = await instance.delete(`/me/settings/bus-stops/${encodeURIComponent(code)}`, {
		params: { direction: GoingOut ? "goingOut" : "goingHome" },
	});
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
	const response = await instance.post(`/me/settings/tracked-services`, {
		direction: toApiDirection(direction),
		code,
		serviceNo,
	});
	return response.data;
};

export const UntrackBusAtBusStop = async (direction: Direction | string, code: string, serviceNo: string) => {
	const response = await instance.delete(`/me/settings/tracked-services/${encodeURIComponent(serviceNo)}`, {
		params: { code, direction: toApiDirection(direction) },
	});
	return response.data;
};

export const LogOut = async () => {
	try {
		const result = await instance.post(`/auth/logout`);
		// returns true if logged out successfully
		return result.data;
	} finally {
		await clearStoredToken();
	}
};

/**
 * Rotate the current token: POSTs with the current token (via the
 * interceptor), stores the returned token, and returns it. The old
 * token is invalidated server-side by the rotation.
 */
export const RefreshToken = async () => {
	const response = await instance.post(`/auth/token/refresh`);
	const token = response.data?.token;
	if (!token) {
		throw new Error("Invalid or expired token");
	}
	await setStoredToken(token);
	return token;
};

/**
 * Delete the signed-in user's own account (DELETE /me). The target is
 * always the authenticated user; no email/id is sent.
 */
export const DeleteMyAccount = async () => {
	const response = await instance.delete(`/me`);
	return response.data;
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
	GetBusStopArrivals,
	GetBusStopDetails,
	GetTrackedServices,
	GetBusStopByCode,
	GetNearbyBusStop,
	SearchBusStop,
	GetSettings,
	UpdateSettings,
	AddCodeToSettings,
	RemoveCodeFromSettings,
	SignIn,
	ExchangeAuthCode,
	TrackBusAtBusStop,
	UntrackBusAtBusStop,
	LogOut,
	RefreshToken,
	DeleteMyAccount,
	CheckTokenExpiry,
	SetInterceptorsForAxiosInstance,
	TOKEN_KEY,
	getStoredToken,
	setStoredToken,
	clearStoredToken,
};
