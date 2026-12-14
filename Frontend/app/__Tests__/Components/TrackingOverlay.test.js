import React from "react";
import { ToastAndroid } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import TrackingOverlay from "../../components/TrackingOverlay/TrackingOverlay";
import {
	TrackBusAtBusStop,
	UntrackBusAtBusStop,
} from "../../api/api";

jest.mock("../../api/api");

const busDetailsData = [
	{ busStopCode: "88888", busService: "888", tracked: true },
	{ busStopCode: "88888", busService: "999", tracked: false },
];

const renderOverlay = (onTrackingChanged = jest.fn()) =>
	render(
		<TrackingOverlay
			trackingVisible={true}
			setTrackingVisible={jest.fn()}
			busDetailsData={busDetailsData}
			direction="goingOut"
			code="88888"
			onTrackingChanged={onTrackingChanged}
		/>
	);

describe("TrackingOverlay toggles", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.spyOn(console, "error").mockImplementation(() => {});
		jest.spyOn(console, "log").mockImplementation(() => {});
		jest.spyOn(ToastAndroid, "show").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("untracking flips the switch immediately, saves instantly, then refreshes", async () => {
		let resolveUntrack;
		UntrackBusAtBusStop.mockImplementationOnce(
			() => new Promise((resolve) => (resolveUntrack = resolve))
		);
		const onTrackingChanged = jest.fn();
		const { getByTestId } = renderOverlay(onTrackingChanged);

		const toggle = getByTestId("tracking-switch-888");
		expect(toggle.props.value).toBe(true);

		await act(async () => {
			fireEvent(toggle, "onValueChange", false);
		});

		// Instant save was fired with this stop/direction/service...
		expect(UntrackBusAtBusStop).toHaveBeenCalledWith(
			"goingOut",
			"88888",
			"888"
		);
		// ...the switch already shows the new state and is disabled in flight.
		expect(getByTestId("tracking-switch-888").props.value).toBe(false);
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(true);

		await act(async () => {
			resolveUntrack({ msg: "Successfully updated untracked buses at bus stop" });
		});
		expect(onTrackingChanged).toHaveBeenCalledTimes(1);
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(false);
	});

	it("tracking a bus calls the track endpoint for that stop", async () => {
		TrackBusAtBusStop.mockImplementationOnce(() => Promise.resolve({ msg: "ok" }));
		const { getByTestId } = renderOverlay();

		const toggle = getByTestId("tracking-switch-999");
		expect(toggle.props.value).toBe(false);

		await act(async () => {
			fireEvent(toggle, "onValueChange", true);
		});

		expect(TrackBusAtBusStop).toHaveBeenCalledWith("goingOut", "88888", "999");
		expect(getByTestId("tracking-switch-999").props.value).toBe(true);
	});

	it("rolls the switch back and warns when the save fails", async () => {
		UntrackBusAtBusStop.mockImplementationOnce(() =>
			Promise.reject(new Error("network down"))
		);
		const onTrackingChanged = jest.fn();
		const { getByTestId } = renderOverlay(onTrackingChanged);

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});

		expect(getByTestId("tracking-switch-888").props.value).toBe(true);
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(ToastAndroid.show).toHaveBeenCalled();
	});
});
