import React from "react";
import { render } from "@testing-library/react-native";
import BusStop from "../../components/BusStop";

jest.mock("../../api/api");

const service = (ServiceNo) => ({
	ServiceNo,
	NextBus: {
		OriginCode: "52009",
		DestinationCode: "84009",
		EstimatedArrival: "2017-06-05T14:55:12+08:00",
		Latitude: "1.3184713333333333",
		Longitude: "103.89202066666667",
		VisitNumber: "1",
		Load: "SEA",
		Feature: "WA",
	},
	NextBus2: {},
	NextBus3: {},
});

const data = {
	BusStopCode: "88888",
	Services: [service("888"), service("999")],
};

describe("BusStop tracked-services filtering", () => {
	it("shows every arriving bus when no tracked filter is given", () => {
		const { getByText } = render(<BusStop busStopData={data} />);
		expect(getByText("888")).toBeTruthy();
		expect(getByText("999")).toBeTruthy();
	});

	it("shows only the tracked buses when a tracked list is given", () => {
		const { getByText, queryByText } = render(
			<BusStop busStopData={data} trackedServiceNos={["999"]} />
		);
		expect(queryByText("888")).toBeNull();
		expect(getByText("999")).toBeTruthy();
	});

	it("shows a dedicated message when no bus is tracked at the stop", () => {
		const { getByText, queryByText } = render(
			<BusStop busStopData={data} trackedServiceNos={[]} />
		);
		expect(getByText("No tracked buses arriving at this stop")).toBeTruthy();
		expect(queryByText("888")).toBeNull();
		expect(queryByText("999")).toBeNull();
	});
});
