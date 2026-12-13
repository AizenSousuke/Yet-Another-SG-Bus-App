import React, { useEffect } from "react";
import { Header, Image, Text } from "react-native-elements";
import MapView, { PROVIDER_GOOGLE, Marker } from "react-native-maps";
import { SafeAreaView } from "react-native-safe-area-context";
import ColourScheme from "../settings/colourScheme.json";

const isValidCoordinate = (latitude: number, longitude: number) => {
	return (
		Number.isFinite(latitude) &&
		Number.isFinite(longitude) &&
		!(latitude === 0 && longitude === 0)
	);
};

const parseCoordinatePair = (
	longitudeValue: any,
	latitudeValue: any
): { latitude: number; longitude: number } | undefined => {
	const longitude = parseFloat(longitudeValue);
	const latitude = parseFloat(latitudeValue);
	if (isValidCoordinate(latitude, longitude)) {
		return { latitude, longitude };
	}
	return undefined;
};

const getStopCoordinates = (
	busStopLocation: any
): { latitude: number; longitude: number } | undefined => {
	if (!busStopLocation) {
		return undefined;
	}
	const candidates = [
		busStopLocation?.Location,
		busStopLocation?.location,
		busStopLocation,
	];
	for (const candidate of candidates) {
		if (!candidate) {
			continue;
		}
		// Legacy flat array [lon, lat]
		if (Array.isArray(candidate)) {
			const parsed = parseCoordinatePair(candidate[0], candidate[1]);
			if (parsed) {
				return parsed;
			}
			continue;
		}
		if (typeof candidate === "object") {
			// GeoJSON { coordinates: [lon, lat] }
			if (Array.isArray(candidate.coordinates)) {
				const parsed = parseCoordinatePair(
					candidate.coordinates[0],
					candidate.coordinates[1]
				);
				if (parsed) {
					return parsed;
				}
				continue;
			}
			// { latitude, longitude } / { lat, lon } shapes
			const latValue =
				candidate.latitude ?? candidate.lat ?? candidate.Latitude;
			const lonValue =
				candidate.longitude ?? candidate.lon ?? candidate.lng ?? candidate.Longitude;
			if (latValue !== undefined || lonValue !== undefined) {
				const parsed = parseCoordinatePair(lonValue, latValue);
				if (parsed) {
					return parsed;
				}
			}
		}
	}
	return undefined;
};

/**
 * Map view of the bus
 */
const BusLocation = ({
	busNumber,
	nextBus,
	busStopLocation,
}: {
	busNumber: string;
	nextBus: any;
	busStopLocation: any;
}) => {
	const busLatitude = parseFloat(
		nextBus?.Latitude ?? nextBus?.latitude ?? ""
	);
	const busLongitude = parseFloat(
		nextBus?.Longitude ?? nextBus?.longitude ?? ""
	);
	const isValidBusCoords = isValidCoordinate(busLatitude, busLongitude);
	const stopCoordinates = getStopCoordinates(busStopLocation);
	const isValidStopCoords = !!stopCoordinates;

	const busRegion = {
		latitude: Number.isFinite(busLatitude) ? busLatitude : 1,
		longitude: Number.isFinite(busLongitude) ? busLongitude : 100,
		latitudeDelta: 0.01,
		longitudeDelta: 0.01,
	};

	const map = React.useRef<MapView>(null);

	useEffect(() => {
		const timeout = setTimeout(() => {
			// Animate to bus stop location if possible
			if (stopCoordinates && map.current) {
				map.current?.animateToRegion?.(
					{
						latitude: stopCoordinates.latitude,
						longitude: stopCoordinates.longitude,
						latitudeDelta: 0.01,
						longitudeDelta: 0.01,
					},
					1000
				);
			}
		}, 2000);
		return () => clearTimeout(timeout);
	}, [stopCoordinates?.latitude, stopCoordinates?.longitude]);

	return (
		<SafeAreaView>
			<Header
				backgroundColor={ColourScheme.header}
				centerComponent={
					<Text
						style={{
							color: "white",
							fontWeight: "bold",
							fontSize: 18,
						}}
					>
						Oi, where is Bus {busNumber} leh?
					</Text>
				}
			></Header>
			{!isValidBusCoords ? (
				<Text style={{ alignSelf: "center" }}>
					No data found from LTA's API. Complain to them ok?
				</Text>
			) : (
				<MapView
					provider={PROVIDER_GOOGLE}
					style={{
						height: 250,
						width: 400,
					}}
					region={busRegion}
					ref={map}
				>
					<Marker coordinate={busRegion}>
						<Image
							source={require("../../assets/bus.png")}
							style={{ height: 30, width: 30, tintColor: "red" }}
							height={30}
							width={30}
						/>
					</Marker>
					{isValidStopCoords && stopCoordinates ? (
						<Marker coordinate={stopCoordinates}>
							<Image
								source={require("../../assets/person.png")}
								style={{ height: 30, width: 30, tintColor: "red" }}
								height={30}
								width={30}
							/>
						</Marker>
					) : null}
				</MapView>
			)}
		</SafeAreaView>
	);
};

export default BusLocation;
