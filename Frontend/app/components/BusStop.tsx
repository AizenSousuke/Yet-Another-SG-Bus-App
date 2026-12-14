import React, { useEffect, useState } from "react";
import { View, Text } from "react-native";
import BusDetails from "./BusDetails";
import AppStyles from "../../assets/css/AppStyles";
import { GetBusStopByCode } from "../api/api";

/**
 * Bus Stop and Bus Services view
 */
const BusStop = ({
	busStopData,
	routeHoursByService,
	trackedServiceNos,
}: {
	busStopData: any;
	routeHoursByService?: Record<string, any>;
	// When given (saved stops only), only these services are shown;
	// undefined means no filtering (search/location lists show all).
	trackedServiceNos?: string[];
}) => {
	const [busStopLocation, setBusStopLocation] = useState({ Location: [] });

	useEffect(() => {
		(async () => {
			try {
				const result: any = await GetBusStopByCode(
					busStopData?.BusStopCode
				);
				// console.log(JSON.stringify(result.busStop));
				const location =
					result?.busStop?.location ??
					result?.busStop?.Location ??
					result?.location ??
					result?.Location;
				setBusStopLocation({ Location: location });
			} catch (error) {
				// Best-effort: location is only used for the map modal.
			}
		})();
	}, []);

	const services = Array.isArray(busStopData?.Services)
		? busStopData.Services
		: [];
	const sortedServices = [...services].sort((a: any, b: any) =>
		String(a.ServiceNo).localeCompare(String(b.ServiceNo))
	);
	const visibleServices =
		trackedServiceNos === undefined
			? sortedServices
			: sortedServices.filter((service: any) =>
					trackedServiceNos.includes(String(service.ServiceNo))
			  );

	return (
		<View style={AppStyles.busStop}>
			{busStopData != null ? (
				sortedServices.length === 0 ? (
					<Text>No buses in operation</Text>
				) : visibleServices.length === 0 ? (
					<Text>No tracked buses arriving at this stop</Text>
				) : (
					visibleServices.map((service: any, key: number) => {
						const serviceKey = service?.ServiceNo
							? `${service.ServiceNo}-${
									service.NextBus?.OriginCode ?? ""
							  }-${service.NextBus?.DestinationCode ?? ""}`
							: String(key);
						return (
							<BusDetails
								key={serviceKey}
								busNumber={service.ServiceNo}
								details={service}
								busStopData={busStopData}
								busStopLocation={busStopLocation}
								operatingHours={
									routeHoursByService?.[service.ServiceNo]
								}
							/>
						);
					})
				)
			) : (
				<Text>No bus stop data found from LTA's API</Text>
			)}
		</View>
	);
};

export default BusStop;
