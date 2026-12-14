import React, { useState, useEffect } from "react";
import { Text, View } from "react-native";
import Collapsible from "react-native-collapsible";
import { Icon, ListItem } from "react-native-elements";
import {
	GetBusStopArrivals,
	GetBusStopByCode,
	GetTrackedServices,
	GetBusRouteDataWithBusStopCode,
} from "../api/api";
import { Pressable } from "react-native";
import BusStop from "./BusStop";
import AppStyles from "../../assets/css/AppStyles";
import ColourScheme from "../settings/colourScheme.json";
import OptionsOverlay from "./OptionsOverlay";
import TrackingOverlay from "./TrackingOverlay/TrackingOverlay";

/**
 * Component that is used for Home\Going out page
 */
const BusStopSaved = ({
	code,
	GoingOut,
	refreshKey,
}: {
	code: any;
	GoingOut: boolean;
	refreshKey?: number;
	// Passed by GoingOut/GoingHome screens (currently unused here).
	settingsUpdaterFunc?: () => void;
}) => {
	const [busStop, setBusStop] = useState(null);
	const [busStopData, setBusStopData] = useState(null);
	const [isCollapsed, setIsCollapsed] = useState(true);
	const [arrow, setArrow] = useState(false);
	const [overlayVisible, setOverlayVisible] = useState(false);
	const [trackingVisible, setTrackingVisible] = useState(false);
	const [busDetailsData, setBusDetailsData] = useState([]);
	const [routeHoursByService, setRouteHoursByService] = useState<
		Record<string, any>
	>({});

	const fetchRouteHours = async (services: any[], stopCode: any) => {
		if (!services || services.length === 0) {
			return;
		}
		const entries = await Promise.all(
			services.map(async (service: any) => {
				const serviceNo = service?.ServiceNo ?? service?.serviceNo;
				if (!serviceNo) {
					return [null, undefined] as const;
				}
				try {
					if (
						typeof GetBusRouteDataWithBusStopCode !== "function"
					) {
						return [String(serviceNo), undefined] as const;
					}
					const res: any = await GetBusRouteDataWithBusStopCode(
						serviceNo,
						stopCode ?? code
					);
					const rows =
						res?.routes ?? res?.data?.routes ?? res?.data ?? res;
					return [String(serviceNo), rows] as const;
				} catch (error) {
					return [String(serviceNo), undefined] as const;
				}
			})
		);
		const nextRouteHours: Record<string, any> = {};
		entries.forEach(([serviceNo, rows]) => {
			if (serviceNo) {
				nextRouteHours[serviceNo] = rows;
			}
		});
		if (Object.keys(nextRouteHours).length > 0) {
			setRouteHoursByService((prev) => ({
				...prev,
				...nextRouteHours,
			}));
		}
	};

	const getBusStopData = async (signal?: AbortSignal) => {
		GetBusStopByCode?.(code)
			?.then((res: any) => {
				if (signal?.aborted) {
					return;
				}
				// console.log("GetBusStopByCode: " + JSON.stringify(res.busStop));
				setBusStop(res?.busStop ?? res?.data?.busStop ?? res);
			})
			.catch((error: any) => {
				if (!signal?.aborted) {
					console.error(error);
				}
			});
		GetBusStopArrivals?.(code, signal)
			?.then((res: any) => {
				if (signal?.aborted) {
					return;
				}
				// console.log("GetBusStop: " + JSON.stringify(res.data));
				const arrivalsData = res?.data ?? res;
				setBusStopData(arrivalsData);
				const services =
					arrivalsData?.Services ?? arrivalsData?.services ?? [];
				fetchRouteHours(
					services,
					arrivalsData?.BusStopCode ??
						arrivalsData?.busStopCode ??
						code
				);
			})
			.catch((error: any) => {
				if (!signal?.aborted) {
					console.error(error);
				}
			});
		GetTrackedServices?.(
			code,
			GoingOut ? "goingOut" : "goingHome",
			signal
		)
			?.then((res: any) => {
				if (signal?.aborted) {
					return;
				}
				// A non-array payload (e.g. body-less 304) must not wipe
				// previously fetched tracked flags.
				if (Array.isArray(res?.data)) {
					setBusDetailsData(res.data);
				}
			})
			.catch((error: any) => {
				if (!signal?.aborted) {
					console.error("Error from GetTrackedServices", error);
				}
			});
	};

	useEffect(() => {
		console.log("Getting data for " + code);
		const controller = new AbortController();
		(async () => await getBusStopData(controller.signal))();
		return () => controller.abort();
	}, [code, refreshKey]);

	// Refresh tracked flags when the tracking modal opens, in case the
	// mount/interval fetch failed (401/network) and the modal would
	// otherwise open empty until the next interval tick.
	useEffect(() => {
		if (trackingVisible) {
			void getBusStopData();
		}
	}, [trackingVisible]);

	useEffect(() => {
		let controller: AbortController | null = null;
		const interval = setInterval(() => {
			controller?.abort();
			controller = new AbortController();
			void getBusStopData(controller.signal);
		}, 30000);
		return () => {
			clearInterval(interval);
			controller?.abort();
		};
	}, [code, GoingOut]);

	return (
		<View>
			<ListItem
				containerStyle={{ backgroundColor: ColourScheme.primary }}
				topDivider
				bottomDivider
				onPress={() => {
					setIsCollapsed(!isCollapsed);
					setArrow(!arrow);
					(async () => await getBusStopData())();
				}}
			>
				<Icon
					name={
						arrow ? "keyboard-arrow-down" : "keyboard-arrow-right"
					}
				/>
				<ListItem.Content>
					<ListItem.Title>
						<Text style={AppStyles.busStopName}>
							{busStop
								? (busStop as any).description
								: "No Bus Stop Name provided"}
						</Text>
					</ListItem.Title>
					<ListItem.Subtitle>
						<Text style={AppStyles.busStopRoadName}>
							{busStop ? (busStop as any).roadName : "No Address provided"}{" "}
							({code ?? "No Bus Stop Code provided"})
						</Text>
					</ListItem.Subtitle>
				</ListItem.Content>
				{trackingVisible ? (
					<TrackingOverlay
						trackingVisible={trackingVisible}
						setTrackingVisible={setTrackingVisible}
						busDetailsData={busDetailsData}
						direction={GoingOut ? "goingOut" : "goingHome"}
						code={code}
						onTrackingChanged={() => getBusStopData()}
					/>
				) : (
					<></>
				)}
				{isCollapsed ? (
					<OptionsOverlay
						overlayVisible={overlayVisible}
						setOverlayVisible={setOverlayVisible}
						setTrackingVisible={setTrackingVisible}
						GoingOut={GoingOut}
						code={code}
					/>
				) : (
					<Pressable
						onPress={() => {
							console.log("Refreshing bus stop " + code);
							getBusStopData();
						}}
						android_ripple={{ borderless: true }}
					>
						<View>
							<Icon name="refresh" />
						</View>
					</Pressable>
				)}
			</ListItem>
			<Collapsible collapsed={isCollapsed}>
				{busStopData != null ? (
					<BusStop
						busStopData={busStopData}
						routeHoursByService={routeHoursByService}
						trackedServiceNos={
							Array.isArray(busDetailsData) &&
							busDetailsData.length > 0
								? busDetailsData
										.filter(
											(d: any) =>
												d.tracked ??
												d.isTracked ??
												true
										)
										.map((d: any) =>
											String(d.busService)
										)
								: undefined
						}
					/>
				) : (
					<Text style={AppStyles.busStopNoData}>No Data</Text>
				)}
			</Collapsible>
		</View>
	);
};

export default BusStopSaved;
