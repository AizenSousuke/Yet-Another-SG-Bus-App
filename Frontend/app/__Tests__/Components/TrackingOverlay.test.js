import React from "react";
import { ToastAndroid } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { Overlay } from "react-native-elements";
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

const renderOverlay = (onTrackingChanged = jest.fn()) => {
	const setTrackingVisible = jest.fn();
	const utils = render(
		<TrackingOverlay
			trackingVisible={true}
			setTrackingVisible={setTrackingVisible}
			busDetailsData={busDetailsData}
			direction="goingOut"
			code="88888"
			onTrackingChanged={onTrackingChanged}
		/>
	);
	// The modal's only close path is the backdrop press.
	const closeModal = () =>
		act(async () => {
			await utils.UNSAFE_getByType(Overlay).props.onBackdropPress();
		});
	return { ...utils, setTrackingVisible, closeModal };
};

describe("TrackingOverlay toggles (save on close)", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.spyOn(console, "error").mockImplementation(() => {});
		jest.spyOn(console, "log").mockImplementation(() => {});
		jest.spyOn(ToastAndroid, "show").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("flips locally without saving, then saves on close and refreshes", async () => {
		let resolveUntrack;
		UntrackBusAtBusStop.mockImplementationOnce(
			() => new Promise((resolve) => (resolveUntrack = resolve))
		);
		const onTrackingChanged = jest.fn();
		const { getByTestId, setTrackingVisible, closeModal } =
			renderOverlay(onTrackingChanged);

		const toggle = getByTestId("tracking-switch-888");
		expect(toggle.props.value).toBe(true);

		await act(async () => {
			fireEvent(toggle, "onValueChange", false);
		});

		// Local flip only: nothing saved, modal still open.
		expect(getByTestId("tracking-switch-888").props.value).toBe(false);
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
		expect(TrackBusAtBusStop).not.toHaveBeenCalled();
		expect(setTrackingVisible).not.toHaveBeenCalled();

		// Close: save fires, switches disabled in flight, still open.
		const closing = closeModal();
		expect(UntrackBusAtBusStop).toHaveBeenCalledWith(
			"goingOut",
			"88888",
			"888"
		);
		await act(async () => {});
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(true);
		expect(setTrackingVisible).not.toHaveBeenCalledWith(false);

		await act(async () => {
			resolveUntrack({ msg: "Successfully updated untracked buses at bus stop" });
			await closing;
		});
		expect(onTrackingChanged).toHaveBeenCalledTimes(1);
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("saves only the buses whose toggle changed", async () => {
		TrackBusAtBusStop.mockImplementationOnce(() => Promise.resolve({ msg: "ok" }));
		const { getByTestId, closeModal } = renderOverlay();

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-999"), "onValueChange", true);
		});
		expect(TrackBusAtBusStop).not.toHaveBeenCalled();

		await closeModal();

		expect(TrackBusAtBusStop).toHaveBeenCalledTimes(1);
		expect(TrackBusAtBusStop).toHaveBeenCalledWith("goingOut", "88888", "999");
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
	});

	it("closes without saving when nothing changed", async () => {
		const onTrackingChanged = jest.fn();
		const { setTrackingVisible, closeModal } = renderOverlay(onTrackingChanged);

		await closeModal();

		expect(TrackBusAtBusStop).not.toHaveBeenCalled();
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("keeps the modal open with edits intact when the save on close fails", async () => {
		UntrackBusAtBusStop.mockImplementationOnce(() =>
			Promise.reject({
				response: {
					data: {
						msg: "Bus stop setting not found. Please add the bus stop first.",
					},
				},
			})
		);
		const onTrackingChanged = jest.fn();
		const { getByTestId, setTrackingVisible, closeModal } =
			renderOverlay(onTrackingChanged);

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});
		await closeModal();

		// Failed save: the server's reason is shown, still open, edit
		// retained for a retry.
		expect(ToastAndroid.show).toHaveBeenCalledWith(
			"Bus stop setting not found. Please add the bus stop first.",
			ToastAndroid.SHORT
		);
		expect(setTrackingVisible).not.toHaveBeenCalledWith(false);
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(getByTestId("tracking-switch-888").props.value).toBe(false);
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(false);

		// Retry on the next close succeeds (mock now resolves by default)
		// and the modal finally closes.
		UntrackBusAtBusStop.mockImplementationOnce(() => Promise.resolve({ msg: "ok" }));
		await closeModal();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
		expect(onTrackingChanged).toHaveBeenCalledTimes(1);
	});
});
