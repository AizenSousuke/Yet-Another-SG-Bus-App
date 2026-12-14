import { NavigationContainer } from "@react-navigation/native";
import { createStackNavigator } from "@react-navigation/stack";
import React, { useEffect, useState } from "react";
import { Linking, ToastAndroid } from "react-native";
import {
	GetSettings,
	CheckTokenExpiry,
	ExchangeAuthCode,
	SetInterceptorsForAxiosInstance,
	getStoredToken,
	setStoredToken,
	clearStoredToken,
} from "./app/api/api";
import Home from "./app/components/Home";
import { AuthProvider } from "./app/context/AuthContext";
import { SettingsProvider } from "./app/context/SettingsContext";
import LocationModal from "./app/screens/LocationModal";
import Search from "./app/screens/Search";
import { RootState, store } from "./app/redux/store";
import {
	loggedIn,
	setToken,
} from "./app/redux/features/homePage/homePageSlice";
import {
	addBusStopBus,
	emptyBusStop,
} from "./app/redux/features/busStops/busStopsSlice";
import { Direction } from "./app/classes/Enums";
import { useSelector } from "react-redux";
import { ISettingsSchema } from "./app/interfaces/ISetting";
import { IBusStopSetting } from "./app/interfaces/IBusStopSetting";

const Stack = createStackNavigator();

const App = () => {
	// State is coming from Redux store
	// Accesses state.home.token, which means your Redux store has a home slice that contains token.
	let authToken = useSelector((state: RootState) => state.home.token);
	let goingOut = useSelector((state: RootState) => state.busStop.goingOut);
	let goingHome = useSelector((state: RootState) => state.busStop.goingHome);

	useEffect(() => {
		Linking.addEventListener("url", _handleURL);
		// Cold start: a deep link that launched the app is not
		// delivered through the "url" event listener above.
		Linking.getInitialURL()
			.then((url) => {
				if (url) {
					return _handleURL({ url });
				}
			})
			.catch((error) => {
				console.error("Linking.getInitialURL:", error);
			});
		const useEffectLoadTokenFunc = async () => {
			console.log("Running useEffectLoadTokenFunc");
			await _loadToken();
		};

		useEffectLoadTokenFunc().catch((error) => {
			console.error("useEffectLoadTokenFunc:", error);
		});

		return () => {
			// Cleanup
			Linking.removeAllListeners("url");
			console.log("removed event listener");
		};
	}, []);

	const _checkTokenExpiry = async (token: string) => {
		// Fail-closed: any error checking expiry counts as expired.
		return await CheckTokenExpiry(token)
			.then((res) => {
				return res.expired ? true : false;
			})
			.catch((error) => {
				console.error("_checkTokenExpiry: " + error);
				return true;
			});
	};

	const _loadToken = async () => {
		await SetInterceptorsForAxiosInstance();
		if (!authToken) {
			const result = await getStoredToken();
			if (result) {
				if (!(await _checkTokenExpiry(result))) {
					store.dispatch(setToken(result));
					store.dispatch(loggedIn(true));
					// Passing token instead of authToken because setAuthToken is async and updates according to react
					await _loadSettings(result);
					return;
				}

				console.warn("Token has expired");
				await updateToken(null);
				// Ask to re-login to renew token and reload settings
				ToastAndroid.show("Please re-login.", ToastAndroid.SHORT);
			} else {
				ToastAndroid.show(
					"Please re-login. No token in storage.",
					ToastAndroid.SHORT
				);
			}
		}
	};

	const _loadSettings = async (token: string) => {
		if (goingHome === null || goingOut === null) {
			console.log("Loading settings");
			await _getData(token);
		}
	};

	const _handleURL = async (event: any) => {
		try {
			const url: string = event?.url ?? "";
			const rawCode: string | undefined = url
				.split("code=")[1]
				?.split("#_=_")[0]
				?.split("&")[0];
			if (!rawCode) {
				return;
			}
			let code = rawCode;
			try {
				code = decodeURIComponent(rawCode);
			} catch {
				// Keep the raw value; the exchange will fail closed.
			}

			// One-time code exchange (60s TTL, single-use). Store the
			// token before the expiry check so the request interceptor
			// can read it from secure storage.
			const token = await ExchangeAuthCode(code);
			await setStoredToken(token);

			if (await _checkTokenExpiry(token)) {
				await clearStoredToken();
				store.dispatch(setToken(null));
				store.dispatch(loggedIn(false));
				ToastAndroid.show("Please re-login.", ToastAndroid.SHORT);
				return;
			}

			// Save token
			store.dispatch(loggedIn(true));
			store.dispatch(setToken(token));

			// Get settings data (401 clears the token; other errors
			// preserve the existing lists — see _getData).
			await _getData(token);
		} catch {
			// Fail closed on exchange/storage failure: drop any stored
			// token and show the logged-out path. Settings lists are
			// never wiped here. Do not log the error — its request
			// config contains the one-time code.
			await clearStoredToken();
			store.dispatch(setToken(null));
			store.dispatch(loggedIn(false));
			ToastAndroid.show("Please re-login.", ToastAndroid.SHORT);
		}
	};

	const _getData = async (token: string | null = null) => {
		try {
			const res = await GetSettings(token ?? authToken);
			var settings: ISettingsSchema | null = res?.settings?.settingsSchema;
			if (settings) {
				const goingHome: IBusStopSetting[] = settings.goingHome;
				const goingOut: IBusStopSetting[] = settings.goingOut;
				goingOut.forEach((busStop) => {
					store.dispatch(
						addBusStopBus({
							direction: Direction.GoingOut,
							busStopCode: busStop.busStop.busStopCode,
						})
					);
				});
				goingHome.forEach((busStop) => {
					store.dispatch(
						addBusStopBus({
							direction: Direction.GoingHome,
							busStopCode: busStop.busStop.busStopCode,
						})
					);
				});
				if (res?.msg) {
					ToastAndroid.show(res.msg, ToastAndroid.SHORT);
				}
			} else {
				console.error("No Settings in method _getData");
				store.dispatch(
					emptyBusStop({
						direction: Direction.GoingHome,
					})
				);
				store.dispatch(
					emptyBusStop({
						direction: Direction.GoingOut,
					})
				);
				if (res?.msg) {
					ToastAndroid.show(res.msg, ToastAndroid.SHORT);
				}
			}
		} catch (error: any) {
			console.error(error);
			if (error?.response?.status === 401) {
				await clearStoredToken();
				store.dispatch(setToken(null));
				store.dispatch(loggedIn(false));
				ToastAndroid.show("Please re-login.", ToastAndroid.SHORT);
			} else {
				// Preserve the existing bus stop lists on failure.
				ToastAndroid.show(
					"Failed to get settings",
					ToastAndroid.SHORT
				);
			}
		}
	};

	const updateToken = async (token: string | null = null) => {
		try {
			if (!token) {
				await clearStoredToken();
				store.dispatch(setToken(null));
				store.dispatch(loggedIn(false));
				ToastAndroid.show(
					"You have been logged out.",
					ToastAndroid.SHORT
				);
			} else {
				await setStoredToken(token);
				store.dispatch(setToken(token));
				if (token != "") {
					store.dispatch(loggedIn(true));
					ToastAndroid.show(
						"Successfully updated token",
						ToastAndroid.SHORT
					);
				}
			}
		} catch (error: any) {
			ToastAndroid.show(
				error?.message ?? String(error),
				ToastAndroid.SHORT
			);
		}
	};

	return (
		<AuthProvider
			value={authToken}
			updateToken={async () => await updateToken(null)}
		>
			<SettingsProvider
				value={{
					GoingOut: goingOut,
					GoingHome: goingHome,
				}}
				updateSettings={async () => {
					await _getData(authToken);
				}}
			>
				<NavigationContainer>
					<Stack.Navigator>
						<Stack.Screen
							name="Home"
							component={Home}
							options={{ headerShown: false }}
						/>
						<Stack.Screen
							name="Search"
							component={Search}
							options={{
								headerShown: true,
								// headerTintColor: ColourScheme.secondary,
								// headerStyle: { backgroundColor: "black" },
							}}
							listeners={{
								beforeRemove: async () =>
									await _getData(authToken),
							}}
						/>
						<Stack.Screen
							name="Location"
							component={LocationModal}
							options={{
								// headerShown: true,
								// headerTintColor: "white",
								// headerStyle: { backgroundColor: "black" },
								cardStyle: {
									backgroundColor: "transparent",
								},
							}}
							listeners={{
								beforeRemove: async () =>
									await _getData(authToken),
							}}
						/>
					</Stack.Navigator>
				</NavigationContainer>
			</SettingsProvider>
		</AuthProvider>
	);
};

export default App;
