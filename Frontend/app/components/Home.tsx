import React from "react";
import { ToastAndroid, View } from "react-native";
import { Header } from "react-native-elements";
import { LogOut } from "../api/api";
import SearchButton from "./SearchButton";
import TabNavigator from "./TabNavigator";
import AuthConsumer from "../context/AuthContext";
import { CheckTokenExpiry } from "../api/api";
import LocationButton from "./LocationButton";
import ColourScheme from "../settings/colourScheme.json";
import { persistedStore, store } from "../redux/store";
import { signIn } from "../redux/features/homePage/homePageSlice";
import { useSelector } from "react-redux";
import { resetStore } from "../redux/reducers/rootReducer";

export const Home = ({ navigation }: { navigation: any }) => {
	const isLoggedIn = useSelector((state: any) => state.home.isLoggedIn);
	return (
		<View style={{ flex: 1 }}>
			<AuthConsumer>
				{(auth) => {
					return (
						<Header
							backgroundColor={ColourScheme.header}
							placement={"center"}
							leftComponent={{
								icon: "logout",
								color: "white",
								onPress: async () => {
									try {
										await LogOut();
									} catch (error) {
										console.error(error);
									} finally {
										await auth.updateToken();
										store.dispatch(resetStore());
										await persistedStore.purge();
									}
								},
							}}
							centerComponent={{
								text:
									process.env.NODE_ENV === "production"
										? "Yet Another SG Bus App"
										: "Yet Another SG Bus App (Dev)",
								style: {
									color:
										process.env.NODE_ENV === "production"
											? "white"
											: "lightgreen",
									fontSize: 18,
								},
								testID: "header",
							}}
							rightComponent={{
								icon: isLoggedIn ? "person" : "login",
								// icon: auth.token ? "person" : "login",
								color: "white",
								onPress: async () => {
									// Get token from the store
									let result = store.getState().home.token;

									// Check if the token has expired on the server end.
									// Fail-closed: a missing token or any error
									// checking it counts as expired (as in App).
									const tokenExpiry = await CheckTokenExpiry(
										result
									).catch((error: any) => {
										ToastAndroid.show(
											"Error: " +
												(error?.message ?? String(error)),
											ToastAndroid.SHORT
										);

										return { expired: true };
									});

									if (
										!result ||
										tokenExpiry?.expired == true
									) {
										// Sign in and Get new token
										store.dispatch(signIn());
									} else {
										ToastAndroid.show(
											"You have already logged in",
											1000
										);
									}
								},
							}}
						/>
					);
				}}
			</AuthConsumer>
			<TabNavigator />
			<LocationButton
				onPress={() => {
					navigation.navigate("Location");
				}}
			/>
			<SearchButton
				onPress={() => {
					navigation.navigate("Search");
				}}
			/>
		</View>
	);
};

export default Home;
