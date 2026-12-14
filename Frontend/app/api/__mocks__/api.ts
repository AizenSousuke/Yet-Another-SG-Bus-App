export const ExchangeAuthCode = jest.fn().mockResolvedValue("mock-token");
export const GetBusStopByCode = jest.fn().mockResolvedValue({
    busStop: {
        busStopCode: "44221",
        description: "Sample Description",
        roadName: "Sample Road Name",
        location: {
            type: "Point",
            coordinates: [
                103.771459794786,
                1.37656055754166
            ]
        },
    }
});
export const GetBusRouteDataWithBusStopCode = jest.fn().mockImplementation(
    async (serviceNo: string, busStopCode: string) => ({
        routes: [
            {
                serviceNo: serviceNo ?? "171",
                busStopCode: busStopCode ?? "44221",
                wd_firstBus: "0530",
                wd_lastBus: "2330",
                sat_firstBus: "0600",
                sat_lastBus: "2330",
                sun_firstBus: "0600",
                sun_lastBus: "2330"
            }
        ]
    })
);
export const GetBusStop = jest.fn().mockResolvedValue({
    data: {
        BusStopCode: "44221",
        Services: [
            {
                ServiceNo: "171",
                Operator: "TTS",
                NextBus: {
                    OriginCode: "59009",
                    DestinationCode: "59009",
                    EstimatedArrival: "2023-02-15T09:12:27+08:00",
                    Latitude: "1.3766951666666667",
                    Longitude: "103.77152733333334",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "59009",
                    DestinationCode: "59009",
                    EstimatedArrival: "2023-02-15T09:21:10+08:00",
                    Latitude: "1.402927",
                    Longitude: "103.7734205",
                    VisitNumber: "2",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "59009",
                    DestinationCode: "59009",
                    EstimatedArrival: "2023-02-15T09:30:16+08:00",
                    Latitude: "1.412433",
                    Longitude: "103.78906516666666",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "184",
                Operator: "SMRT",
                NextBus: {
                    OriginCode: "44989",
                    DestinationCode: "44989",
                    EstimatedArrival: "2023-02-15T09:20:42+08:00",
                    Latitude: "1.3856701666666666",
                    Longitude: "103.757206",
                    VisitNumber: "1",
                    Load: "LSD",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "44989",
                    DestinationCode: "44989",
                    EstimatedArrival: "2023-02-15T09:25:37+08:00",
                    Latitude: "1.390941",
                    Longitude: "103.75635666666666",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "BD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "44989",
                    DestinationCode: "44989",
                    EstimatedArrival: "2023-02-15T09:36:41+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "960",
                Operator: "SMRT",
                NextBus: {
                    OriginCode: "02099",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:21:53+08:00",
                    Latitude: "0.0",
                    Longitude: "0.0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 0
                },
                NextBus2: {
                    OriginCode: "02099",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:24:38+08:00",
                    Latitude: "1.3239830000000001",
                    Longitude: "103.82665183333333",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "02099",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:38:26+08:00",
                    Latitude: "1.3045368333333334",
                    Longitude: "103.85095",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "963",
                Operator: "TTS",
                NextBus: {
                    OriginCode: "46009",
                    DestinationCode: "14009",
                    EstimatedArrival: "2023-02-15T09:14:57+08:00",
                    Latitude: "1.3743405",
                    Longitude: "103.77832283333333",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "46009",
                    DestinationCode: "14009",
                    EstimatedArrival: "2023-02-15T09:28:01+08:00",
                    Latitude: "1.4321488333333334",
                    Longitude: "103.77419216666667",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "46009",
                    DestinationCode: "14009",
                    EstimatedArrival: "2023-02-15T09:29:58+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "966",
                Operator: "TTS",
                NextBus: {
                    OriginCode: "46009",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:15:05+08:00",
                    Latitude: "1.3777718333333333",
                    Longitude: "103.7766495",
                    VisitNumber: "1",
                    Load: "SDA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "46009",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:25:25+08:00",
                    Latitude: "1.4253149999999999",
                    Longitude: "103.77101633333334",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "46009",
                    DestinationCode: "46009",
                    EstimatedArrival: "2023-02-15T09:30:01+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "972M",
                Operator: "SMRT",
                NextBus: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:29:05+08:00",
                    Latitude: "1.3868446666666667",
                    Longitude: "103.7649695",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:38:47+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:56:47+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "973",
                Operator: "SMRT",
                NextBus: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:14:16+08:00",
                    Latitude: "1.3789708333333333",
                    Longitude: "103.7694475",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:25:57+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "",
                    DestinationCode: "",
                    EstimatedArrival: "",
                    Latitude: "",
                    Longitude: "",
                    VisitNumber: "",
                    Load: "",
                    Feature: "",
                    Type: "",
                    Monitored: 0
                }
            },
            {
                ServiceNo: "976",
                Operator: "SMRT",
                NextBus: {
                    OriginCode: "44009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:21:31+08:00",
                    Latitude: "1.3882765",
                    Longitude: "103.7642615",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "44009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:40:18+08:00",
                    Latitude: "1.3828756666666666",
                    Longitude: "103.74281433333333",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "44009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:53:41+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                }
            },
            {
                ServiceNo: "225G",
                Operator: "SBST",
                NextBus: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:18:31+08:00",
                    Latitude: "1.3882765",
                    Longitude: "103.7642615",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "SD",
                    Monitored: 1
                },
                NextBus2: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:28:18+08:00",
                    Latitude: "1.3828756666666666",
                    Longitude: "103.74281433333333",
                    VisitNumber: "1",
                    Load: "SDA",
                    Feature: "WAB",
                    Type: "DD",
                    Monitored: 1
                },
                NextBus3: {
                    OriginCode: "45009",
                    DestinationCode: "45009",
                    EstimatedArrival: "2023-02-15T09:43:41+08:00",
                    Latitude: "0",
                    Longitude: "0",
                    VisitNumber: "1",
                    Load: "SEA",
                    Feature: "WAB",
                    Type: "BD",
                    Monitored: 1
                }
            }
        ]
    }
});


// G15: arrivals and tracked-services moved to /bus-stops/...; the
// settings calls moved to /me/... (see ../api.ts). GetBusStopArrivals
// reuses the GetBusStop fixture above; GetBusStopDetails kept as alias.
export const GetBusStopArrivals = GetBusStop;
export const GetTrackedServices = jest.fn().mockResolvedValue({
    data: [
        {
            busStopCode: "44221",
            busService: "171",
            tracked: true
        }
    ]
});
export const GetBusStopDetails = jest.fn().mockImplementation(
    async (direction: string, code: string) => GetTrackedServices(code, direction)
);
export const GetSettings = jest.fn().mockResolvedValue({
    msg: "Successfully loaded settings",
    settings: null
});
export const UpdateSettings = jest.fn().mockResolvedValue({
    msg: "Successfully updated settings."
});
export const AddCodeToSettings = jest.fn().mockResolvedValue({
    msg: "Successfully updated code to settings"
});
export const RemoveCodeFromSettings = jest.fn().mockResolvedValue({
    msg: "Successfully removed code from settings"
});
export const TrackBusAtBusStop = jest.fn().mockResolvedValue({
    msg: "Successfully updated tracked buses at bus stop"
});
export const UntrackBusAtBusStop = jest.fn().mockResolvedValue({
    msg: "Successfully updated untracked buses at bus stop"
});
export const LogOut = jest.fn().mockResolvedValue(true);
export const RefreshToken = jest.fn().mockResolvedValue("mock-token");
export const DeleteMyAccount = jest.fn().mockResolvedValue({
    msg: "Removed user with email: mock@example.com"
});
export const CheckTokenExpiry = jest.fn().mockResolvedValue({
    msg: "Token has not expired",
    expired: false
});

export default {};
