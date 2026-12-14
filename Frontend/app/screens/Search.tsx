import React, { useEffect, useState, useRef } from "react";
import {
	FlatList,
	ToastAndroid,
	ActivityIndicator,
	View,
	Text,
	ViewabilityConfig,
} from "react-native";
import { SearchBar } from "react-native-elements";
import { SearchBusStop } from "../api/api";
import BusStopListPureComponent from "../components/BusStopListPureComponent";

// Type-only cast: installed react-native-elements types require a
// `platform` prop on SearchBar that this usage omits at runtime.
const SearchBarAny = SearchBar as any;

const options = {
	keys: ["busStopCode", "roadName"],
	minMatchCharLength: 4,
};

const renderItem = ({ item }: { item: any }) => (
	<BusStopListPureComponent
		name={item.description}
		address={item.roadName}
		code={item.busStopCode}
	/>
);

const Search = () => {
	const [search, updateSearch] = useState("");
	const [busStops, setBusStops] = useState([]);
	const searchLength = 1;
	const limitResultsPerPage = 5;
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const searchBarRef = useRef<any>(null);

	const searchForBusStops = async () => {
		// Search for bus stops
		if (search.length >= searchLength) {
			ToastAndroid.show("Searching", ToastAndroid.SHORT);
			setLoading(true);
			setError(null);

			try {
				const res = await SearchBusStop(search);
				if (res?.msg) {
					ToastAndroid.show(res.msg, ToastAndroid.SHORT);
				}
				setBusStops(res?.details ?? []);
			} catch (err: any) {
				console.error(err);
				const message =
					err?.message ?? "Search failed";
				setError(message);
				setBusStops([]);
				ToastAndroid.show(
					"Error in SearchBusStop: " + message,
					ToastAndroid.SHORT
				);
			} finally {
				setLoading(false);
			}
		} else {
			ToastAndroid.show(
				"Enter at least 1 character.",
				ToastAndroid.SHORT
			);
		}
	};

	const viewabilityConfig: ViewabilityConfig = {
		minimumViewTime: 1000,
	};

	useEffect(() => {
		console.log("UseEffect has been executed");
		setTimeout(() => {
			searchBarRef.current?.focus();
		}, 500);
	}, []);

	return (
		<FlatList
			ListHeaderComponent={
				<SearchBarAny
					placeholder={"Search for a bus stop"}
					onChangeText={((value: string) => {
						updateSearch(value);
					}) as any}
					onSubmitEditing={() => {
						console.log("Searching for: " + search);
						searchForBusStops();
					}}
					value={search.toString()}
					ref={searchBarRef}
					style={{
						paddingTop: 10,
						paddingBottom: 10,
					}}
				/>
			}
			windowSize={5}
			// For search bar
			stickyHeaderIndices={[0]}
			initialNumToRender={limitResultsPerPage}
			maxToRenderPerBatch={limitResultsPerPage}
			data={busStops}
			renderItem={renderItem}
			keyExtractor={(item) => item.busStopCode}
			viewabilityConfig={viewabilityConfig}
			ListEmptyComponent={
				loading ? (
					<ActivityIndicator
						animating={loading}
						size={"large"}
						style={{ padding: 10 }}
					/>
				) : error ? (
					<Text style={{ textAlign: "center", padding: 10 }}>
						{error}
					</Text>
				) : (
					<View></View>
				)
			}
		/>
	);
};

export default Search;
