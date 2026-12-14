import React, { PureComponent } from "react";
import { Pressable, Text, ToastAndroid, View } from "react-native";
import Collapsible from "react-native-collapsible";
import { Icon, ListItem, Overlay } from "react-native-elements";
import AppStyles from "../../assets/css/AppStyles";
import { AddCodeToSettings, GetBusStopArrivals } from "../api/api";
import AuthConsumer from "../context/AuthContext";
import BusStop from "./BusStop";
import SettingsConsumer from "../context/SettingsContext";

// Type-only casts: the installed react-native / react-native-elements types
// disagree on the TV props (`hasTVPreferredFocus`, `tvParallaxProperties`)
// this file passes (as undefined) to ListItem/Icon. Same components at runtime.
const ListItemAny = ListItem as any;
const IconAny = Icon as any;

interface Props {
	name: string;
	address: string;
	code: string;
	CollapseEvent?: (code: string) => any;
}

interface State {
	isCollapsed: boolean;
	arrow: boolean;
	overlayVisible: boolean;
	busStopData: any;
}

/**
 * Component for Location and Search pages
 */
export default class BusStopListPureComponent extends PureComponent<
	Props,
	State
> {
	constructor(props: any) {
		super(props);
		this.state = {
			arrow: false,
			overlayVisible: false,
			isCollapsed: true,
			busStopData: null,
		};
		
		this.getBusStopData = this.getBusStopData.bind(this);
	}

	getBusStopData() {
		GetBusStopArrivals(this.props.code)
			.then((res) => {
				this.setState(
					(prevState) => {
						return { ...prevState, busStopData: res.data };
					},
					() => {}
				);
			})
			.catch((error) => console.error(error));
	}

	componentWillUnmount() {
		// fix Warning: Can't perform a React state update on an unmounted component
		this.setState = (state, callback) => {
			return;
		};
	}

	render() {
		const { name, address, code } = this.props;

		return (
				<>
					<ListItemAny
						topDivider
						bottomDivider
						onPress={() => {
							this.setState(
								(state) => ({
									isCollapsed: !state.isCollapsed,
								}),
								() => {
									// For use in Location page
									if (
										!this.state.isCollapsed &&
										this.props.CollapseEvent
									) {
										// console.log("Firing CollapseEvent event");
										this.props.CollapseEvent(this.props.code);
									}

									// if state is not collapsed, then load data
									if (!this.state.isCollapsed) {
										console.log(`Loading bus stop data for bus stop code: ${code}`);
										this.getBusStopData();
									}
								}
							);
							this.setState((state) => ({ arrow: !state.arrow }));
						}}
						hasTVPreferredFocus={undefined}
						tvParallaxProperties={undefined}
					>
						<IconAny
							name={
								this.state.arrow
									? "keyboard-arrow-down"
									: "keyboard-arrow-right"
							}
							tvParallaxProperties={undefined}
						/>
						<ListItem.Content>
							<ListItem.Title>
								<Text style={AppStyles.busStopName}>
									{name ?? "Bus Stop Name"}
								</Text>
							</ListItem.Title>
							<ListItem.Subtitle>
								<Text style={AppStyles.busStopRoadName}>
									{address ?? "Address"} (
									{code ?? "Bus Stop Code"})
								</Text>
							</ListItem.Subtitle>
						</ListItem.Content>
						{this.state.isCollapsed ? (
							<Pressable
								onPress={() =>
									this.setState((state) => ({
										overlayVisible: !state.overlayVisible,
									}))
								}
								android_ripple={{ borderless: true }}
							>
								<View>
									<IconAny
										name="more-vert"
										tvParallaxProperties={undefined}
									/>
									<Overlay
										isVisible={this.state.overlayVisible}
										onBackdropPress={() =>
											this.setState((state) => ({
												overlayVisible:
													!state.overlayVisible,
											}))
										}
									>
										<SettingsConsumer>
											{(settings: any) => {
												return (
												<AuthConsumer>
													{(auth) => {
														return (
															<View>
																<ListItemAny
																	hasTVPreferredFocus={
																		undefined
																	}
																	tvParallaxProperties={
																		undefined
																	}
																>
																	<ListItem.Title>
																		Add to:
																	</ListItem.Title>
																</ListItemAny>
																<ListItemAny
																	onPress={() => {
																		this.setState(
																			(state) => ({
																				overlayVisible:
																					!state.overlayVisible,
																			}),
																			() => {
																				AddCodeToSettings(
																					auth.token,
																					code
																				)
																					.then(
																						(
																							res
																						) => {
																							if (res?.msg) {
																								ToastAndroid.show(
																									res.msg,
																									ToastAndroid.SHORT
																								);
																							}

																							// Refresh state
																							settings?.updateSettings();
																						}
																					)
																					.catch(
																						(
																							error
																						) => {
																							ToastAndroid.show(
																								"Error when saving setting",
																								ToastAndroid.SHORT
																							);
																						}
																					);
																			}
																		);
																	}}
																	hasTVPreferredFocus={
																		undefined
																	}
																	tvParallaxProperties={
																		undefined
																	}
																>
																	<ListItem.Subtitle>
																		Going Out
																	</ListItem.Subtitle>
																</ListItemAny>
																<ListItemAny
																	onPress={() => {
																		this.setState(
																			(state) => ({
																				overlayVisible:
																					!state.overlayVisible,
																			}),
																			() => {
																				AddCodeToSettings(
																					auth.token,
																					code,
																					false
																				)
																					.then(
																						(
																							res
																						) => {
																							if (res?.msg) {
																								ToastAndroid.show(
																									res.msg,
																									ToastAndroid.SHORT
																								);
																							}
																							
																							// Refresh state
																							settings?.updateSettings();
																						}
																					)
																					.catch(
																						(
																							error
																						) => {
																							ToastAndroid.show(
																								"Error when saving setting",
																								ToastAndroid.SHORT
																							);
																						}
																					);
																			}
																		);
																	}}
																	hasTVPreferredFocus={
																		undefined
																	}
																	tvParallaxProperties={
																		undefined
																	}
																>
																	<ListItem.Subtitle>
																		Going Home
																	</ListItem.Subtitle>
																</ListItemAny>
															</View>
														);
													}}
												</AuthConsumer>
											)}}
										</SettingsConsumer>
									</Overlay>
								</View>
							</Pressable>
						) : (
							<Pressable
								onPress={() => {
									console.log("Refreshing bus stop " + code);
									this.getBusStopData();
								}}
								android_ripple={{ borderless: true }}
							>
								<View>
									<IconAny
										name="refresh"
										tvParallaxProperties={undefined}
									/>
								</View>
							</Pressable>
						)}
					</ListItemAny>
					<Collapsible collapsed={this.state.isCollapsed}>
						{this.state.busStopData != null ? (
							<BusStop busStopData={this.state.busStopData} />
						) : (
							<Text style={AppStyles.busStopNoData}>No Data</Text>
						)}
					</Collapsible>
				</>
		);
	}
}
