import { useEffect, useState } from "react";
import { Pressable, View, Text, SafeAreaView, ToastAndroid } from "react-native";
import { Card, Header, Overlay } from "react-native-elements";
import AppStyles from "../../../assets/css/AppStyles";
import TrackingBusDetails from "../TrackingBusDetails";
import ColourScheme from "../../settings/colourScheme.json";
import { ScrollView } from "react-native-gesture-handler";
import { TrackBusAtBusStop, UntrackBusAtBusStop } from "../../api/api";

// Type-only cast: installed react-native-elements types omit `children`
// on CardProps, though Card renders children at runtime.
const CardAny = Card as any;

interface ITrackingOverlay {
	trackingVisible: boolean;
	setTrackingVisible: Function;
	busDetailsData: ITrackingBusDetailsData[];
	direction?: string;
	code?: string;
	onTrackingChanged?: () => void;
}

export interface ITrackingBusDetailsData {
	busStopCode: string;
	busService: string;
	// Backend reports `tracked`; older callers used `isTracked`.
	tracked?: boolean;
	isTracked?: boolean;
	// True while this bus's save is in flight (switch disabled).
	disabled?: boolean;
	setTrackingForBus: (
		busStopCode: string,
		busService: string,
		tracked: boolean
	) => void | Promise<void>;
}

const TrackingOverlay = ({
	trackingVisible,
	setTrackingVisible,
	busDetailsData,
	direction,
	code,
	onTrackingChanged,
}: ITrackingOverlay) => {
	// Local optimistic copy so a toggle flips instantly; re-synced whenever
	// the parent refetches the tracked flags after a successful save.
	const [localData, setLocalData] =
		useState<ITrackingBusDetailsData[]>(busDetailsData);
	const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});

	useEffect(() => {
		setLocalData(busDetailsData);
	}, [busDetailsData]);

	// Thread the per-item bus stop (and its service) through the
	// callback so the correct stop is tracked/untracked per row.
	const setTrackingForBus = async (
		item: ITrackingBusDetailsData,
		tracked: boolean
	) => {
		const payloadDirection = direction ?? "goingOut";
		const payloadCode = code ?? item.busStopCode;
		const pendingKey = `${payloadCode}:${item.busService}`;
		const previousData = localData;
		// Optimistic flip; the row is disabled until the save settles.
		setLocalData((prev) =>
			prev.map((d) =>
				d.busStopCode === item.busStopCode &&
				d.busService === item.busService
					? { ...d, tracked: tracked, isTracked: tracked }
					: d
			)
		);
		setPendingKeys((prev) => ({ ...prev, [pendingKey]: true }));
		try {
			// Instant save to the database on toggle.
			if (tracked) {
				await TrackBusAtBusStop(
					payloadDirection,
					payloadCode,
					item.busService
				);
			} else {
				await UntrackBusAtBusStop(
					payloadDirection,
					payloadCode,
					item.busService
				);
			}
			onTrackingChanged?.();
		} catch (error) {
			// Roll the switch back; the stored state did not change.
			setLocalData(previousData);
			ToastAndroid.show(
				"Failed to update tracked bus",
				ToastAndroid.SHORT
			);
		} finally {
			setPendingKeys((prev) => ({ ...prev, [pendingKey]: false }));
		}
	};

	return (
		<Pressable android_ripple={{ borderless: true }}>
			<Overlay
				isVisible={trackingVisible}
				onBackdropPress={() => setTrackingVisible(false)}
				animationType="fade"
				overlayStyle={{ width: "80%", height: "80%", padding: 0 }}
			>
				<SafeAreaView style={{ flex: 1 }}>
					<Header
						centerComponent={
							<Text style={AppStyles.headerStyle}>Tracking</Text>
						}
						backgroundColor={ColourScheme.header}
					/>
					<CardAny containerStyle={{ flex: 1, margin: 0 }}>
						<Card.Title>
							Tracking these buses for this bus stop:
						</Card.Title>
						<Card.Divider />
						<View>
							<ScrollView>
								{/* <Text>{JSON.stringify(busDetailsData)}</Text> */}
								{localData.length > 0 ? (
									localData.map(
										(
											data: ITrackingBusDetailsData
										) => {
											const isTracked =
												data.tracked ??
												data.isTracked ??
												true;
											const pendingKey = `${
												code ?? data.busStopCode
											}:${data.busService}`;
											return (
												<TrackingBusDetails
													key={`${data.busStopCode}-${data.busService}`}
													busStopCode={
														data.busStopCode
													}
													busService={data.busService}
													isTracked={isTracked}
													disabled={
														!!pendingKeys[
															pendingKey
														]
													}
													setTrackingForBus={(
														busStopCode: string,
														busService: string,
														tracked: boolean
													) =>
														setTrackingForBus(
															{
																...data,
																busStopCode,
																busService,
															},
															tracked
														)
													}
												/>
											);
										}
									)
								) : (
									<Text style={AppStyles.noData}>
										No Bus Services
									</Text>
								)}
							</ScrollView>
						</View>
					</CardAny>
				</SafeAreaView>
			</Overlay>
		</Pressable>
	);
};

export default TrackingOverlay;
