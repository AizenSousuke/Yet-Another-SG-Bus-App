import { useEffect, useRef, useState } from "react";
import { Pressable, View, Text, SafeAreaView, ToastAndroid } from "react-native";
import { Button, Card, Header, Overlay } from "react-native-elements";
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
	const trackedOf = (d: ITrackingBusDetailsData) =>
		d.tracked ?? d.isTracked ?? true;

	// Snapshot at mount (the parent only mounts this while open): the
	// baseline for the save diff. The tracked data may only arrive after
	// opening (parent fetches on mount/interval), so keep following prop
	// updates until the user edits — then stop, so refetches never
	// clobber pending toggles.
	const [initialData, setInitialData] = useState(busDetailsData);
	const [localData, setLocalData] =
		useState<ITrackingBusDetailsData[]>(busDetailsData);
	const [isSaving, setIsSaving] = useState(false);
	const editedRef = useRef(false);

	useEffect(() => {
		if (!editedRef.current) {
			setLocalData(busDetailsData);
			setInitialData(busDetailsData);
		}
	}, [busDetailsData]);

	// Local-only flip: nothing is saved until OK.
	// Thread the per-item bus stop (and its service) through the
	// callback so the correct stop is tracked/untracked per row.
	const setTrackingForBus = (
		item: ITrackingBusDetailsData,
		tracked: boolean
	) => {
		editedRef.current = true;
		setLocalData((prev) =>
			prev.map((d) =>
				d.busStopCode === item.busStopCode &&
				d.busService === item.busService
					? { ...d, tracked: tracked, isTracked: tracked }
					: d
			)
		);
	};

	// Cancel discards the local edits (also the backdrop-press path).
	const handleCancel = () => {
		if (isSaving) {
			return;
		}
		setTrackingVisible(false);
	};

	// OK: persist only the rows whose toggle changed since the modal
	// opened. On failure the modal stays open with the edits intact so
	// the user can retry; on success the parent refetches and closes.
	const handleSave = async () => {
		if (isSaving) {
			return;
		}
		const payloadDirection = direction ?? "goingOut";
		const changed = localData.filter((d) => {
			const original = initialData.find(
				(o) =>
					o.busStopCode === d.busStopCode &&
					o.busService === d.busService
			);
			return !!original && trackedOf(original) !== trackedOf(d);
		});
		if (changed.length === 0) {
			setTrackingVisible(false);
			return;
		}
		setIsSaving(true);
		try {
			for (const d of changed) {
				const payloadCode = code ?? d.busStopCode;
				if (trackedOf(d)) {
					await TrackBusAtBusStop(
						payloadDirection,
						payloadCode,
						d.busService
					);
				} else {
					await UntrackBusAtBusStop(
						payloadDirection,
						payloadCode,
						d.busService
					);
				}
			}
		} catch (error) {
			// Surface the server's reason (e.g. stop not saved backend-side)
			// when there is one; network failures have no response msg.
			const serverMsg = (error as any)?.response?.data?.msg;
			ToastAndroid.show(
				typeof serverMsg === "string" && serverMsg
					? serverMsg
					: "Failed to save tracked buses",
				ToastAndroid.SHORT
			);
			setIsSaving(false);
			return;
		}
		setIsSaving(false);
		onTrackingChanged?.();
		setTrackingVisible(false);
	};

	return (
		<Pressable android_ripple={{ borderless: true }}>
			<Overlay
				isVisible={trackingVisible}
				onBackdropPress={() => handleCancel()}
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
						<View style={{ flex: 1 }}>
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
											return (
												<TrackingBusDetails
													key={`${data.busStopCode}-${data.busService}`}
													busStopCode={
														data.busStopCode
													}
													busService={data.busService}
													isTracked={isTracked}
													disabled={isSaving}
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
						<View
							style={{
								flexDirection: "row",
								justifyContent: "space-between",
								padding: 12,
							}}
						>
							<Button
								title="Cancel"
								testID="tracking-cancel-btn"
								buttonStyle={{
									backgroundColor: ColourScheme.header,
								}}
								disabled={isSaving}
								onPress={handleCancel}
							/>
							<Button
								title="OK"
								testID="tracking-ok-btn"
								buttonStyle={{
									backgroundColor: ColourScheme.header,
								}}
								disabled={isSaving}
								loading={isSaving}
								onPress={() => handleSave()}
							/>
						</View>
					</CardAny>
				</SafeAreaView>
			</Overlay>
		</Pressable>
	);
};

export default TrackingOverlay;
