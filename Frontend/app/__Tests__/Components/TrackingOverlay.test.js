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
	const pressOk = async () => {
		await act(async () => {
			fireEvent.press(utils.getByTestId("tracking-ok-btn"));
		});
		await act(async () => {});
	};
	const pressCancel = async () => {
		await act(async () => {
			fireEvent.press(utils.getByTestId("tracking-cancel-btn"));
		});
	};
	// Backdrop press is the cancel path.
	const pressBackdrop = () =>
		act(async () => {
			await utils.UNSAFE_getByType(Overlay).props.onBackdropPress();
		});
	return { ...utils, setTrackingVisible, pressOk, pressCancel, pressBackdrop };
};

describe("TrackingOverlay data arrival after open", () => {
	beforeEach(() => {
		jest.spyOn(console, "log").mockImplementation(() => {});
	});
	afterEach(() => {
		jest.restoreAllMocks();
	});

	const overlay = (data) => (
		<TrackingOverlay
			trackingVisible={true}
			setTrackingVisible={jest.fn()}
			busDetailsData={data}
			direction="goingOut"
			code="88888"
		/>
	);

	it("populates when the tracked data arrives after opening, before any edit", async () => {
		const { rerender, getByTestId, queryByText } = render(overlay([]));
		expect(queryByText("No Bus Services")).toBeTruthy();

		rerender(overlay(busDetailsData));

		expect(getByTestId("tracking-switch-888")).toBeTruthy();
		expect(getByTestId("tracking-switch-999").props.value).toBe(false);
	});

	it("does not clobber edits when the parent refetches while open", async () => {
		const { rerender, getByTestId } = render(overlay(busDetailsData));

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});
		expect(getByTestId("tracking-switch-888").props.value).toBe(false);

		// Interval refetch delivers the pre-edit data again.
		rerender(overlay(busDetailsData));

		expect(getByTestId("tracking-switch-888").props.value).toBe(false);
	});
});

describe("TrackingOverlay toggles (OK saves, Cancel discards)", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.spyOn(console, "error").mockImplementation(() => {});
		jest.spyOn(console, "log").mockImplementation(() => {});
		jest.spyOn(ToastAndroid, "show").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("flips locally without saving, then saves on OK and closes", async () => {
		let resolveUntrack;
		UntrackBusAtBusStop.mockImplementationOnce(
			() => new Promise((resolve) => (resolveUntrack = resolve))
		);
		const onTrackingChanged = jest.fn();
		const { getByTestId, setTrackingVisible, pressOk } =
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

		// OK: save fires, controls disabled in flight, still open.
		await act(async () => {
			fireEvent.press(getByTestId("tracking-ok-btn"));
		});
		await act(async () => {});
		expect(UntrackBusAtBusStop).toHaveBeenCalledWith(
			"goingOut",
			"88888",
			"888"
		);
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(true);
		expect(setTrackingVisible).not.toHaveBeenCalledWith(false);

		await act(async () => {
			resolveUntrack({ msg: "Successfully updated untracked buses at bus stop" });
			await act(async () => {});
		});
		expect(onTrackingChanged).toHaveBeenCalledTimes(1);
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("saves only the buses whose toggle changed", async () => {
		TrackBusAtBusStop.mockImplementationOnce(() => Promise.resolve({ msg: "ok" }));
		const { getByTestId, pressOk } = renderOverlay();

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-999"), "onValueChange", true);
		});
		expect(TrackBusAtBusStop).not.toHaveBeenCalled();

		await pressOk();

		expect(TrackBusAtBusStop).toHaveBeenCalledTimes(1);
		expect(TrackBusAtBusStop).toHaveBeenCalledWith("goingOut", "88888", "999");
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
	});

	it("Cancel discards edits without saving", async () => {
		const onTrackingChanged = jest.fn();
		const { getByTestId, setTrackingVisible, pressCancel } =
			renderOverlay(onTrackingChanged);

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});
		await act(async () => {
			fireEvent(getByTestId("tracking-switch-999"), "onValueChange", true);
		});
		await pressCancel();

		expect(TrackBusAtBusStop).not.toHaveBeenCalled();
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("backdrop press cancels without saving", async () => {
		const { getByTestId, setTrackingVisible, pressBackdrop } =
			renderOverlay();

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});
		await pressBackdrop();

		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("OK with no changes closes without saving", async () => {
		const onTrackingChanged = jest.fn();
		const { setTrackingVisible, pressOk } = renderOverlay(onTrackingChanged);

		await pressOk();

		expect(TrackBusAtBusStop).not.toHaveBeenCalled();
		expect(UntrackBusAtBusStop).not.toHaveBeenCalled();
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
	});

	it("keeps the modal open with edits intact when the save on OK fails", async () => {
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
		const { getByTestId, setTrackingVisible, pressOk } =
			renderOverlay(onTrackingChanged);

		await act(async () => {
			fireEvent(getByTestId("tracking-switch-888"), "onValueChange", false);
		});
		await pressOk();

		// Failed save: server reason shown, still open, edit retained.
		expect(ToastAndroid.show).toHaveBeenCalledWith(
			"Bus stop setting not found. Please add the bus stop first.",
			ToastAndroid.SHORT
		);
		expect(setTrackingVisible).not.toHaveBeenCalledWith(false);
		expect(onTrackingChanged).not.toHaveBeenCalled();
		expect(getByTestId("tracking-switch-888").props.value).toBe(false);
		expect(getByTestId("tracking-switch-888").props.disabled).toBe(false);

		// Retry via OK succeeds (mock now resolves) and closes.
		UntrackBusAtBusStop.mockImplementationOnce(() => Promise.resolve({ msg: "ok" }));
		await pressOk();
		expect(setTrackingVisible).toHaveBeenCalledWith(false);
		expect(onTrackingChanged).toHaveBeenCalledTimes(1);
	});
});
