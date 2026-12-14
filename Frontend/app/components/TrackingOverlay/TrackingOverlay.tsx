import { useEffect } from "react";
import { Pressable, View, Text, SafeAreaView } from "react-native";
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
	// Thread the per-item bus stop (and its service) through the
	// callback so the correct stop is tracked/untracked per row.
	const setTrackingForBus = async (
		item: ITrackingBusDetailsData,
		tracked: boolean
	) => {
		try {
			const payloadDirection = direction ?? "GoingOut";
			const payloadCode = code ?? item.busStopCode;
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
			// UI stays prop-driven; the caller refreshes via
			// onTrackingChanged on success.
			console.error(error);
		}
	};
	useEffect(() => {
		// console.log(`TrackingOverlay mounted`);
	}, []);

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
								{busDetailsData.length > 0 ? (
									busDetailsData.map(
										(
											data: ITrackingBusDetailsData,
											index
										) => {
											const isTracked =
												data.tracked ??
												data.isTracked ??
												true;
											return (
												<TrackingBusDetails
													key={index}
													busStopCode={
														data.busStopCode
													}
													busService={data.busService}
													isTracked={isTracked}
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
