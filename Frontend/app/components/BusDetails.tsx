import moment from "moment";
import React, { useState, useEffect } from "react";
import { View, Text } from "react-native";
import * as Progress from "react-native-progress";
import AppStyles from "../../assets/css/AppStyles";
import BusLocation from "./BusLocation";
import BusInformation from "./BusInformation";
import ModalAdder from "./common/ModalAdder";

const GetValueForLoad = (load: string) => {
	switch (String(load ?? "").toUpperCase()) {
		case "SEA":
			return 0.2;
		case "SDA":
			return 0.6;
		case "LSD":
			return 0.9;
		default:
			return 0.9;
	}
};

const GetColorForLoad = (load: string) => {
	switch (String(load ?? "").toUpperCase()) {
		case "SEA":
			return "green";
		case "SDA":
			return "orange";
		case "LSD":
			return "red";
		default:
			return "red";
	}
};

const GetBusTypeLabel = (type: any) => {
	switch (String(type ?? "").toUpperCase()) {
		case "SD":
			return "Single";
		case "DD":
			return "Double";
		case "BD":
			return "Bendy";
		default:
			return "";
	}
};

const GetEstimatedArrivalMinute = (estimatedArrivalTime: string) => {
	if (!estimatedArrivalTime) {
		return "No Data";
	}
	var timeNow = moment().utcOffset("+08:00");
	var time2 = moment(estimatedArrivalTime);
	if (!time2.isValid()) {
		return "No Data";
	}
	var diffMs = time2.diff(timeNow, "milliseconds");
	var mins = Math.floor(diffMs / 60000);

	if (mins >= 1) {
		return `${mins} min`;
	} else {
		return "Arr";
	}
};

const parseHHMMToMinutes = (value: any): number | undefined => {
	if (value === undefined || value === null) {
		return undefined;
	}
	const str = String(value).trim();
	if (!str) {
		return undefined;
	}
	let digits = str.replace(/[^0-9]/g, "");
	if (digits.length === 3) {
		digits = "0" + digits;
	}
	if (digits.length > 4) {
		digits = digits.slice(0, 4);
	}
	if (digits.length !== 4) {
		return undefined;
	}
	const hours = parseInt(digits.slice(0, 2), 10);
	const minutes = parseInt(digits.slice(2), 10);
	if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
		return undefined;
	}
	return hours * 60 + minutes;
};

const getRowValue = (row: any, key: string): any => {
	if (!row || typeof row !== "object") {
		return undefined;
	}
	if (row[key] !== undefined) {
		return row[key];
	}
	const lowerKey = key.toLowerCase();
	for (const rowKey of Object.keys(row)) {
		if (rowKey.toLowerCase() === lowerKey) {
			return row[rowKey];
		}
	}
	return undefined;
};

const normalizeOperatingRows = (operatingHours: any): any[] => {
	if (!operatingHours) {
		return [];
	}
	if (Array.isArray(operatingHours)) {
		return operatingHours;
	}
	if (Array.isArray(operatingHours.routes)) {
		return operatingHours.routes;
	}
	if (Array.isArray(operatingHours.data?.routes)) {
		return operatingHours.data.routes;
	}
	if (Array.isArray(operatingHours.data)) {
		return operatingHours.data;
	}
	if (typeof operatingHours === "object") {
		return [operatingHours];
	}
	return [];
};

const pickOperatingRow = (
	operatingHours: any,
	serviceNo: any,
	busStopCode: any
): any => {
	const rows = normalizeOperatingRows(operatingHours);
	if (!rows.length) {
		return undefined;
	}
	const matching = rows.filter((row: any) => {
		const rowServiceNo = getRowValue(row, "ServiceNo");
		const rowBusStopCode = getRowValue(row, "BusStopCode");
		const serviceOk =
			rowServiceNo === undefined ||
			rowServiceNo === null ||
			rowServiceNo === "" ||
			serviceNo === undefined ||
			serviceNo === null ||
			serviceNo === "" ||
			String(rowServiceNo) === String(serviceNo);
		const stopOk =
			rowBusStopCode === undefined ||
			rowBusStopCode === null ||
			rowBusStopCode === "" ||
			busStopCode === undefined ||
			busStopCode === null ||
			busStopCode === "" ||
			String(rowBusStopCode) === String(busStopCode);
		return serviceOk && stopOk;
	});
	return matching[0];
};

const getFirstLastForDay = (row: any, dayPrefix: string) => {
	const prefixes =
		dayPrefix === "WD" ? ["WD", "weekday"] : [dayPrefix];
	let first: any;
	let last: any;
	for (const prefix of prefixes) {
		if (first === undefined) {
			first = getRowValue(row, `${prefix}_FirstBus`);
		}
		if (last === undefined) {
			last = getRowValue(row, `${prefix}_LastBus`);
		}
		// Nested shape e.g. { WD: { FirstBus, LastBus } } / { wd: { firstBus, lastBus } }
		const nested = getRowValue(row, prefix);
		if (nested && typeof nested === "object") {
			if (first === undefined) {
				first =
					getRowValue(nested, "FirstBus") ??
					getRowValue(nested, "first") ??
					getRowValue(nested, "start");
			}
			if (last === undefined) {
				last =
					getRowValue(nested, "LastBus") ??
					getRowValue(nested, "last") ??
					getRowValue(nested, "end");
			}
		}
	}
	if (first === undefined) {
		first =
			getRowValue(row, "FirstBus") ??
			getRowValue(row, "first") ??
			getRowValue(row, "start");
	}
	if (last === undefined) {
		last =
			getRowValue(row, "LastBus") ??
			getRowValue(row, "last") ??
			getRowValue(row, "end");
	}
	return { first, last };
};

const GetAdvisementMessage = (
	operatingHours: any,
	serviceNo: any,
	busStopCode: any
) => {
	const row = pickOperatingRow(operatingHours, serviceNo, busStopCode);
	if (!row) {
		return "No Data";
	}
	const nowSST = moment().utcOffset("+08:00");
	const day = nowSST.day();
	const dayPrefix = day === 0 ? "SUN" : day === 6 ? "SAT" : "WD";
	const { first, last } = getFirstLastForDay(row, dayPrefix);
	const firstMinutes = parseHHMMToMinutes(first);
	const lastMinutes = parseHHMMToMinutes(last);
	if (firstMinutes === undefined || lastMinutes === undefined) {
		return "No Data";
	}
	const nowMinutes = nowSST.hour() * 60 + nowSST.minute();
	const inOperation =
		lastMinutes < firstMinutes
			? nowMinutes >= firstMinutes || nowMinutes <= lastMinutes
			: nowMinutes >= firstMinutes && nowMinutes <= lastMinutes;
	return inOperation ? "No Est. Available" : "Not In Operation";
};

/**
 * Bus detail component (for arrival time)
 */
const BusDetails = ({
	busStopData,
	busNumber,
	details,
	busStopLocation,
	operatingHours,
}: {
	busStopData: any;
	busNumber: string;
	details: any;
	busStopLocation: any;
	operatingHours?: any;
}) => {
	const [number, setNumber] = useState(busNumber);
	const [data, setData] = useState(details);

	useEffect(() => {
		setNumber(busNumber);
		setData(details);
	}, [busNumber, details]);

	const serviceNoForHours = data?.ServiceNo ?? busNumber ?? number;
	const busStopCodeForHours =
		busStopData?.BusStopCode ??
		busStopData?.busStopCode ??
		data?.BusStopCode ??
		data?.busStopCode;

	const renderSlot = (slot: any) => {
		if (slot?.Load) {
			const typeLabel = GetBusTypeLabel(slot?.Type);
			const visitNumber = slot?.VisitNumber;
			const showVisit = !!(
				visitNumber &&
				visitNumber !== "1" &&
				visitNumber !== 1
			);
			const showWAB = slot?.Feature === "WAB";
			const showSched = slot?.Monitored === 0 || slot?.Monitored === "0";
			return (
				<>
					<View
						style={{
							flexDirection: "row",
							justifyContent: "center",
							alignItems: "center",
						}}
					>
						<Text style={AppStyles.busType}>{typeLabel}</Text>
						{showWAB ? (
							<Text style={[AppStyles.busType, { marginLeft: 4 }]}>
								WAB
							</Text>
						) : null}
						{showVisit ? (
							<Text style={[AppStyles.busType, { marginLeft: 4 }]}>
								{`(visit ${visitNumber})`}
							</Text>
						) : null}
					</View>
					<Progress.Bar
						progress={GetValueForLoad(slot?.Load)}
						color={GetColorForLoad(slot?.Load)}
						width={50}
					/>
					<View
						style={{
							flexDirection: "row",
							justifyContent: "center",
							alignItems: "center",
						}}
					>
						<Text style={AppStyles.estimatedArrival}>
							{GetEstimatedArrivalMinute(
								slot?.EstimatedArrival
							).toString()}
						</Text>
						{showSched ? (
							<Text
								style={[
									AppStyles.estimatedArrival,
									{ marginLeft: 4 },
								]}
							>
								(sched)
							</Text>
						) : null}
					</View>
				</>
			);
		}
		return (
			<Text style={AppStyles.noData}>
				{GetAdvisementMessage(
					operatingHours,
					serviceNoForHours,
					busStopCodeForHours
				)}
			</Text>
		);
	};

	return (
		<View style={AppStyles.busDetails}>
			<ModalAdder
				modalElement={
					<BusInformation
						busNumber={number}
						busStopCode={busStopData?.BusStopCode}
					/>
				}
				style={{
					flex: 0.2,
				}}
			>
				<View style={{ flexDirection: "column" }}>
					<Text style={[AppStyles.busNumber]}>{number}</Text>
				</View>
			</ModalAdder>
			<ModalAdder
				modalElement={
					<BusLocation
						busNumber={details?.ServiceNo}
						nextBus={details?.NextBus}
						busStopLocation={busStopLocation}
					/>
				}
				style={AppStyles.modal}
			>
				<View style={{ flexDirection: "column" }}>
					{renderSlot(data?.NextBus)}
				</View>
				<View style={{ flexDirection: "column" }}>
					{renderSlot(data?.NextBus2)}
				</View>
				<View style={{ flexDirection: "column" }}>
					{renderSlot(data?.NextBus3)}
				</View>
			</ModalAdder>
		</View>
	);
};

export default BusDetails;
