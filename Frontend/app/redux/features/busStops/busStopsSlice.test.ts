// BusStopsSlice tests, rewritten for the current slice shape.
//
// The previous version asserted the pre-Prisma/e2e-era state shape
// (`{isLoading, GoingOut, GoingHome}` keyed by bus-stop code with a `Buses`
// map) that the slice no longer has: state is now
// `{ goingOut: IBusStopSetting[], goingHome: IBusStopSetting[] }` and
// `addBusStopBus` appends `{ busStop: { busStopCode }, busStopServices: [] }`
// (busNumber tracking in the reducer is currently commented out upstream).

import { BusStopsSlice, addBusStopBus, removeBusStopBus, getSettings } from './busStopsSlice';
import { configureStore } from '@reduxjs/toolkit';
import api from '../../../api/api';
import { Direction } from '../../../classes/Enums';

jest.mock('../../../api/api', () => ({
    GetSettings: jest.fn()
}));

const mockGetSettings = api.GetSettings as unknown as jest.Mock;

describe('BusStopsSlice', () => {
    let store: any;

    beforeEach(() => {
        jest.clearAllMocks();
        store = configureStore({
            reducer: {
                BusStops: BusStopsSlice.reducer
            }
        });
    });

    test('should handle initial state', () => {
        const state = store.getState().BusStops;
        expect(state).toEqual({ goingOut: [], goingHome: [] });
    });

    test('should handle addBusStopBus action', () => {
        store.dispatch(addBusStopBus({
            direction: Direction.GoingOut,
            busStopCode: '123',
            busNumber: '456'
        }));

        const state = store.getState().BusStops;
        expect(state.goingOut).toEqual([
            { busStop: { busStopCode: '123' }, busStopServices: [] }
        ]);
        expect(state.goingHome).toEqual([]);
    });

    test('should handle addBusStopBus action without busNumber provided', () => {
        store.dispatch(addBusStopBus({
            direction: Direction.GoingOut,
            busStopCode: '123'
        }));

        const state = store.getState().BusStops;
        expect(state.goingOut).toEqual([
            { busStop: { busStopCode: '123' }, busStopServices: [] }
        ]);
    });

    test('should not duplicate an existing bus stop code', () => {
        const action = addBusStopBus({
            direction: Direction.GoingHome,
            busStopCode: '123',
            busNumber: '456'
        });

        store.dispatch(action);
        store.dispatch(action);
        const state = store.getState().BusStops;

        expect(state.goingHome).toHaveLength(1);
        expect(state.goingHome[0].busStop.busStopCode).toBe('123');
    });

    test('should handle removeBusStopBus action', () => {
        store.dispatch(addBusStopBus({
            direction: Direction.GoingOut,
            busStopCode: '123',
            busNumber: '456'
        }));

        store.dispatch(removeBusStopBus({
            direction: Direction.GoingOut,
            busStopCode: '123'
        }));
        const state = store.getState().BusStops;

        expect(state.goingOut).toEqual([]);
    });

    test('should delete undefined without errors', () => {
        store.dispatch(removeBusStopBus({
            direction: Direction.GoingOut,
            busStopCode: '111'
        }));
        const state = store.getState().BusStops;

        expect(state.goingOut).toEqual([]);
    });

    test('should handle goingOut', () => {
        const goingOut = [{ busStop: { busStopCode: '1' }, busStopServices: [] }];
        store.dispatch(BusStopsSlice.actions.goingOut(goingOut));
        const state = store.getState().BusStops;
        expect(state.goingOut).toEqual(goingOut);
    });

    test('should handle goingHome', () => {
        const goingHome = [{ busStop: { busStopCode: '2' }, busStopServices: [] }];
        store.dispatch(BusStopsSlice.actions.goingHome(goingHome));
        const state = store.getState().BusStops;
        expect(state.goingHome).toEqual(goingHome);
    });

    test('should handle getSettings pending and fulfilled', async () => {
        const goingOut = [{ busStop: { busStopCode: 'out1' }, busStopServices: [] }];
        const goingHome = [{ busStop: { busStopCode: 'home1' }, busStopServices: [] }];
        const mockSettings = {
            settings: {
                Settings: {
                    GoingOut: goingOut,
                    GoingHome: goingHome
                }
            }
        };
        mockGetSettings.mockResolvedValueOnce(mockSettings);

        const token = 'test-token';
        await store.dispatch(getSettings(token));
        const state = store.getState().BusStops;

        expect(api.GetSettings).toHaveBeenCalledWith(token);
        expect(state.goingOut).toEqual(goingOut);
        expect(state.goingHome).toEqual(goingHome);
    });

    test('should handle getSettings rejected', async () => {
        mockGetSettings.mockRejectedValueOnce(new Error('Failed to fetch settings'));

        const token = 'test-token';
        await store.dispatch(getSettings(token));
        const state = store.getState().BusStops;

        expect(api.GetSettings).toHaveBeenCalledWith(token);
        // Rejection only raises a toast upstream; state stays at initial.
        expect(state).toEqual({ goingOut: [], goingHome: [] });
    });
});
