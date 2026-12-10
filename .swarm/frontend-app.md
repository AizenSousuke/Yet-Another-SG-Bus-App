# Swarm findings — FRONTEND APP (`Frontend/App.tsx` + `Frontend/app/`)

Date: 2026-12-09 · Worker scope: frontend app code · Method: direct file reads only
(no shell; tests were NOT run). Line references are 1-based into each file.

Files read in full: `Frontend/index.js`, `Frontend/App.tsx`,
`Frontend/app/api/api.ts`, all `app/screens/*`, all `app/components/*`,
`app/redux/**` (store, 3 slices, rootReducer + legacy reducers/actions),
`app/context/*`, `app/classes/*`, `app/interfaces/*`, `app/hooks/useLocalStorage.js`,
`Frontend/jest.config.js`, `Frontend/package.json`, `Frontend/app.json`,
plus backend route files only to verify endpoint mappings.

---

## 1. Startup, providers & navigation

### Real entry chain (STRUCTURE §4.1 implies App.tsx is the root; it is not)
`Frontend/index.js` (entry, `registerRootComponent`) →
Redux `<Provider store>` + `<PersistGate persistor>` →
`App.tsx` → `AuthProvider` → `SettingsProvider` → `NavigationContainer` →
`Stack.Navigator` with 3 screens.

`App.tsx` startup effect (`App.tsx:36-59`), runs once on mount:
1. Logs `Constants.expoConfig.extra`, registers `Linking.addEventListener("url", _handleURL)`
   (`App.tsx:42`); cleanup removes all url listeners (`App.tsx:56`).
2. `_loadToken()` (`App.tsx:78-116`): only if Redux `home.token` is falsy, reads
   AsyncStorage under `process.env.TOKEN ?? Constants?.expoConfig?.extra?.TOKEN`
   (`App.tsx:82-83`), then `CheckTokenExpiry(token)`.
   - not expired → `setToken(result)` then `_loadSettings(result)` (`App.tsx:88-93`)
   - expired → `updateToken(null)` (removes storage token, `setToken(null)`,
     `loggedIn(false)`, toast) (`App.tsx:96-102`, `218-259`)
   - no token → toast "Please re-login. No token in storage." (`App.tsx:104-108`)
3. Always (end of `_loadToken`): `SetInterceptorsForAxiosInstance()` (`App.tsx:114-115`) —
   no guard against duplicate interceptors if App remounts.

`_loadSettings` (`App.tsx:118-123`) calls `_getData` only when `goingHome === null || goingOut === null`.
**Nuance:** the busStops slice initial state is `[]`, not `null`, so on a cold start with a
valid stored token this usually skips the backend fetch and relies on redux-persist data.

`_getData` (`App.tsx:156-216`) → `GetSettings(token)`; reads
`res.settings?.settingsSchema`; dispatches `addBusStopBus({direction, busStopCode})` per
saved stop for both directions; on empty settings dispatches `emptyBusStop` for both
directions; toasts `res.msg`.

### Deep-link login
`_handleURL` (`App.tsx:125-154`): parses `event.url.split("token=")[1].split("#_=_")[0]`
(Facebook OAuth redirect), stores token in AsyncStorage, dispatches `loggedIn(true)` +
`setToken(token)`, then `_getData(token)`. Only the runtime `url` event is handled —
there is no `Linking.getInitialURL()` call, so a cold-start deep link is not processed.
The whole handler is try/catch-wrapped (a URL without `token=` throws and is caught).

### Navigation stack (`App.tsx:279-316`)
| Screen | Component | Options | Listener |
|---|---|---|---|
| `Home` | `components/Home` | `headerShown: false` | — |
| `Search` | `screens/Search` | header shown | `beforeRemove` → `_getData(authToken)` |
| `Location` | `screens/LocationModal` | `cardStyle.backgroundColor: "transparent"` (header still shown by default) | `beforeRemove` → `_getData(authToken)` |

`Home` internally renders the bottom-tab navigator (`Going Out` / `Going Home`).

### Contexts (legacy JS contexts still actively used)
- `AuthContext.js`: `Provider` exposes `{ token: props.value, updateToken }`; default export
  is the Consumer. Provided in `App.tsx:262-265`; consumed by `Home.tsx:22`,
  `BusStopListPureComponent.tsx:146`, `OptionsOverlay.tsx:42`.
- `SettingsContext.js`: Provider exposes `{ settings: props.value, updateSettings }`;
  provided in `App.tsx:266-278`; consumed by `TabNavigator.tsx:12`,
  `BusStopListPureComponent.tsx:143`, `OptionsOverlay.tsx:45`.
  (`props.value` is `{ GoingOut, GoingHome }` from the Redux-selected arrays.)

---

## 2. API client (`app/api/api.ts`) → backend endpoint mapping

Axios instance: `baseURL = process.env.BACKEND_API ?? Constants.expoConfig?.extra?.BACKEND_API`
(`api.ts:7`, `25-29`). Module-level shared config object `data` (`api.ts:13-23`) holds headers
(`Accept`, `Content-Type`, `x-auth-token`, CORS headers) and is mutated by several calls
(`data.headers[...]`, `data.body = ...` in `SaveSettings`, `api.ts:193/213`).

`SetInterceptorsForAxiosInstance` (`api.ts:33-46`): registers a request interceptor that reads
the token from AsyncStorage key `process.env.TOKEN ?? "TOKEN"` and sets `x-auth-token` on the
config. Note this key expression differs from App.tsx's storage key
(`process.env.TOKEN ?? extra.TOKEN`) — consistent only when `extra.TOKEN === "TOKEN"`
(the README snippet uses `TOKEN: "TOKEN"`, so it works in practice, but it is fragile).

| api.ts fn (line) | Request | Backend route | Verdict |
|---|---|---|---|
| `GetBusRouteDataWithBusStopCode` (48) | GET `/busroutes/:busNumber/:busStopCode` | `/api/busroutes/:serviceNo/:busStopCode` (`busroutes.ts:18`) | ✅ |
| `GetBusRouteData` (55) | GET `/busroutes/:busNumber` | `/api/busroutes/:serviceNo` (`busroutes.ts:55`) | ✅ |
| `GetBusStopList` (62) | GET `/busstops` (no `code` query) | `/api/busstops/` calls `req.query.code.toString()` (`busstops.ts:25`) | ⚠️ would throw → 500; **never used** by any component |
| `GetBusStop` (67) | GET `/busstops/:code` | `/api/busstops/:code` (`busstops.ts:129`) | ✅ |
| `GetBusStopDetails` (72) | GET `/settings/busstop/details/:direction/:code` | `/api/settings/busStop/details/:direction/:code` (`settings.ts:343`) | ⚠️ path case differs (`busstop` vs `busStop`). Express default routing is case-insensitive, so it likely matches — **not verified at runtime** |
| `GetBusStopByCode` (78) | GET `/busstops?code=:code` | `/api/busstops/` reads `req.query.code` (`busstops.ts:23-38`) | ✅ (missing from STRUCTURE §4.3 list) |
| `GetNearbyBusStop` (83) | GET `/busstops/nearest?longitude=&latitude=&maxDistance=` | `/api/busstops/nearest` (`busstops.ts:86`) | ✅ |
| `SearchBusStop` (106) | GET `/busstops/search?term=` | `/api/busstops/search` (`busstops.ts:45`) | ✅ |
| `GetBus` (116) | GET `/bus?number=:number` | only `/api/bus/details/:busStopCode/:serviceNo` exists (`bus.ts:36`) | ❌ **no matching backend route**; **never used** |
| `GetSettings` (121) | GET `/settings` (+ token in headers) | `/api/settings/` auth (`settings.ts:13`) | ✅ |
| `SaveSettings` (137) | GET `/settings`, then PUT `/settings/update/all` | `settings.ts:13`, `settings.ts:71` | ✅ (but only called from commented-out code, `BusStopListPureComponent.tsx:177/230`) |
| `AddCodeToSettings` (231) | PUT `/settings/update` | `settings.ts:146` | ✅ |
| `RemoveCodeFromSettings` (252) | PUT `/settings/remove` | `settings.ts:255` | ✅ |
| `SignIn` (273) | opens browser `${api}/auth/facebook` (`expo-web-browser`) | `/api/auth/facebook…` (`auth.ts:46/54`) | ✅ |
| `TrackBusAtBusStop` (289) | POST `/setting/update/direction/code/track` | `/api/settings/update/direction/code/track` (`settings.ts:447`) | ❌ **confirmed mismatch** (singular `setting`); **never called** |
| `LogOut` (297) | GET `/auth/logout` | `auth.ts:140` | ✅ |
| `CheckTokenExpiry` (303) | GET `/auth/checkTokenExpiry` | `auth.ts:99` | ✅ |

Default export (`api.ts:314-329`) omits `AddCodeToSettings`, `TrackBusAtBusStop`,
`GetBusStopDetails`, and `SetInterceptorsForAxiosInstance` (they are only named exports).

---

## 3. Screens (`app/screens/`)

| Screen | Purpose | Data/state |
|---|---|---|
| `GoingOut.tsx` | Saved "Going Out" bus-stop list | `useSelector` `home.isLoading`, `busStop.goingOut`; renders `BusStopSaved` per entry (`GoingOut={true}`); pull-to-refresh calls `props.updateSettings()` (owned by `SettingsContext`, injected through `TabNavigator` children). `isLoading` is never set true anywhere → refresh spinner is inert |
| `GoingHome.tsx` | Mirror for "Going Home" | same, `busStop.goingHome`, `GoingOut={false}` |
| `Search.tsx` | Bus-stop search | Local state `search`, `busStops`, `loading`; `SearchBusStop(term)` → `FlatList` of `BusStopListPureComponent`; search bar auto-focused after 500 ms (`Search.tsx:80-85`); min 1 char |
| `LocationModal.tsx` | Map + nearby stops | `expo-location` foreground permission + `react-native-maps` (`PROVIDER_GOOGLE`); `API.GetNearbyBusStop(lng, lat)`; markers + `FlatList` with pull-to-refresh; `CollapseEvent` fits map to marker and shows callout |
| `BusStopDetails.tsx` | Placeholder | Static `<Text>Bus Stop Details</Text>`; **never imported or registered** (dead stub) |

Note: `TabNavigator` passes `children={(navigation, route) => ...}` (`TabNavigator.tsx:25/34`);
React Navigation v5 calls children with a single `{ navigation, route }` object, so the first
arg is that object. It works in practice only because `GoingOut/GoingHome` just read
`props.updateSettings` (spread from `{...settings}`).

---

## 4. Components (`app/components/`)

| Component | Purpose / key interactions |
|---|---|
| `Home.tsx` | App "home shell": header (left logout icon, centre title with dev/prod label, right login/person icon), `TabNavigator`, `LocationButton`, `SearchButton`. Uses `AuthConsumer`; logout calls `auth.updateToken()`, `LogOut()`, `dispatch(resetStore())`, `persistedStore.purge()` (`Home.tsx:31-41`). Right icon checks `home.token` via `CheckTokenExpiry`; if missing/expired dispatches `signIn()` thunk, else "already logged in" toast |
| `TabNavigator.tsx` | Bottom tabs `Going Out` / `Going Home` (`@react-navigation/bottom-tabs`), wraps children in `SettingsConsumer` and spreads settings props |
| `BusStop.tsx` | Given LTA arrival data (`busStopData`), sorts services and renders one `BusDetails` per bus service; fetches stop coordinates via `GetBusStopByCode` |
| `BusStopSaved.tsx` | Card for one saved stop: loads `GetBusStopByCode` (name/road), `GetBusStop` (arrival data), `GetBusStopDetails(direction, code)`; collapsible `BusStop`; shows `OptionsOverlay` (more-vert) or refresh pressable; hosts `TrackingOverlay` |
| `BusStopListPureComponent.tsx` | Class `PureComponent` used by Search + Location lists: collapsible row, lazy `GetBusStop` fetch, overlay to add stop to Going Out / Going Home via `AddCodeToSettings`; consumes `SettingsConsumer` + `AuthConsumer`; optional `CollapseEvent` callback for the map |
| `BusDetails.tsx` | One bus service row: `ModalAdder` → `BusInformation` (service info) and → `BusLocation` (map); load bar (SEA/SDA/other), next-3-bus arrival minutes via `moment` |
| `BusInformation.tsx` | Modal: `ButtonGroup` `Information` / `Route`; Information tab renders `Table`; Route tab renders accordion of route stops; `GetBusRouteDataWithBusStopCode` / `GetBusRouteData` |
| `BusLocation.tsx` | Map with bus marker and user/bus-stop marker; animates to bus-stop location |
| `Table.tsx` | First/last bus times table (weekday, Sat, Sun) |
| `SearchButton.tsx` / `LocationButton.tsx` | `FloatingAction` buttons (search / gps) |
| `common/ModalAdder.tsx` | Generic pressable that opens an `Overlay` with `modalElement`; used by `BusDetails` |
| `TrackingOverlay/TrackingOverlay.tsx` | "Tracking" overlay listing `TrackingBusDetails`; local `setTrackingForBus` is a **stub that only `console.log`s** (`TrackingOverlay.tsx:26-34`). Interface expects `isTracked` |
| `OptionsOverlay/OptionsOverlay.tsx` | More-vert overlay: "Track Buses" (shows TrackingOverlay) and "Delete" (dispatch `removeBusStopBus`, then `RemoveCodeFromSettings`). Consumes Auth + Settings contexts |
| `TrackingBusDetails/TrackingBusDetails.tsx` | Row: service no, stop code, `Switch` (default `isTracked = true`) calling `setTrackingForBus` |

Overlay modules keep the `ComponentName/index.ts` barrel pattern (verified for all three).

---

## 5. State architecture verdict

### Active store (`app/redux/store.ts`, persisted by `redux-persist` key `root`, v1, AsyncStorage, + `redux-logger`)
`rootReducer.ts` combines **only three slices**:
```
home:     { isLoggedIn, isLoading, token }                       // homePageSlice
busStop:  { goingOut: IBusStopSetting[], goingHome: IBusStopSetting[] }  // busStopsSlice
settings: { darkMode, createdAt, updatedAt?, settingsSchema? }   // settingsSlice
```
`resetStore` is a `createAction('RESET')`; rootReducer sets `state = undefined` on it (`rootReducer.ts:15-25`).

Slice actions:
- `homePageSlice`: `loggedIn`, `setToken`; async thunk `signIn` (dispatched by `Home.tsx:92`).
- `busStopsSlice`: `addBusStopBus` (adds `{ busStop: { busStopCode }, busStopServices: [] }` if missing; bus-number handling commented out), `removeBusStopBus` (whole stop when no `busNumber`; when `busNumber` given, calls `.filter` without assigning the result → no-op), `emptyBusStop` (resets one direction), `goingOut`/`goingHome` setters (not exported), thunk `getSettings` (only used by the test; its fulfilled handler reads `action.payload.settings?.Settings?.GoingOut` which does **not** match the real `settings.settingsSchema.goingOut` payload).
- `settingsSlice`: `updateSettings`, `removeSettings` — **never dispatched anywhere** (registered in store but unused).

Consumers (verified by grep):
- `useSelector`: `App.tsx` (`home.token`, `busStop.goingOut/goingHome`), `Home.tsx` (`home.isLoggedIn`), `GoingOut.tsx` / `GoingHome.tsx` (`home.isLoading`, direction arrays).
- `dispatch`: `App.tsx` (`setToken`, `loggedIn`, `addBusStopBus`, `emptyBusStop`), `Home.tsx` (`signIn`, `resetStore`), `OptionsOverlay.tsx` (`removeBusStopBus`).

### Legacy Redux is dead code (stronger than STRUCTURE's "still alongside")
- `reducers/userReducer.ts`, `settingsReducer.ts`, `busStopReducer.ts` are **not wired into the store**: `rootReducer.ts` imports only the three slices, and `// user: userReducer` is commented out (`rootReducer.ts:11`).
- No screen/component imports legacy actions or reducers. The only importers of `redux/actions/*` are the legacy reducers themselves (`userReducer.ts:2`, `settingsReducer.ts:1`).
- `classes/UserData.ts` is used only by `userActions.ts`/`userReducer.ts`; `classes/SettingsData.ts` is used nowhere; `hooks/useLocalStorage.js` is used nowhere (and is non-functional in RN: it calls `localStorage` and returns no setter).

---

## 6. Classes, interfaces, hooks

- `classes/Enums.ts`: `enum Direction { GoingOut = "GoingOut", GoingHome = "GoingHome" }` (string enum).
- `classes/UserData.ts`: user fields (`userId`, `userName`, `userEmail`, `userAvatar`, `userIsAdmin`, `socialId`, `userIsLoggedIn`, `token`, `refreshToken`, `tokenExpiryDate`) + `toPlainObject()`. Only legacy dead code uses it.
- `classes/SettingsData.ts`: `SettingsData { goingOut?, goingHome?, theme: ThemeData, dateUpdated? }`, `ThemeData { darkMode }`. Unused.
- `interfaces/ISetting.ts`: `ISetting { darkMode, createdAt, updatedAt?, settingsSchema? }`, `ISettingsSchema { goingOut: IBusStopSetting[], goingHome: IBusStopSetting[] }`.
- `interfaces/IBusStopSetting.ts`: `IBusStopSetting { busStop: IBusStop, busStopServices: IBusStopService[] }`, `IBusStop { busStopCode }`, `IBusStopService { busService: IBusService }`, `IBusService { serviceNo }`.
- `interfaces/IHeaders.ts`: axios default header shape.
- `hooks/useLocalStorage.js`: intended `useState`-backed persisted value; unused and broken for RN (no `localStorage`, no returned setter) (`useLocalStorage.js:1-20`).

---

## 7. Corrections / additions to STRUCTURE.md (§4.1–4.3, plus adjacent)

1. **§2/§4.1 entry point:** `Frontend/index.js` is the true root (Redux `Provider` + `PersistGate` + `registerRootComponent`); `App.tsx` is the component inside it, and it adds the two legacy contexts + navigation.
2. **§4.1 token key:** token is stored under `process.env.TOKEN ?? extra.TOKEN` in `App.tsx`, but the axios interceptor reads `process.env.TOKEN ?? "TOKEN"` (`api.ts:36`) and `updateToken`'s save branch uses `process.env.TOKEN ?? "TOKEN"` (`App.tsx:240`). Consistent only if `extra.TOKEN === "TOKEN"`.
3. **§4.1 settings hydration:** `_loadSettings` only fetches from the backend when the direction arrays are `null`; slice initial state is `[]`, so a cold start with a valid token normally relies on redux-persist rather than `GetSettings`.
4. **§4.1 deep link:** only `Linking.addEventListener("url")`; no `getInitialURL()` handling for cold-start links.
5. **§4.1 navigation:** `Location` screen keeps its header (only `cardStyle` is transparent); `Search` sets `headerShown: true` explicitly.
6. **§4.2:** `BusStopDetails.tsx` is an unregistered stub (never imported). `Home` is a component, not a screen. `BusStopListPureComponent` is a class component.
7. **§4.2:** `useLocalStorage` is unused and non-functional in React Native (`localStorage` does not exist there).
8. **§4.3 API list:** add `GetBusStopByCode` (`/busstops?code=`); `GetBusStopDetails` is also exported but omitted from the default export, as are `AddCodeToSettings`, `TrackBusAtBusStop`, and `SetInterceptorsForAxiosInstance`.
9. **§4.3 tracking mismatch:** **confirmed** `TrackBusAtBusStop` posts to `/setting/update/direction/code/track` vs backend `/api/settings/update/direction/code/track`; additionally it is never called, and the TrackingOverlay toggle is a stub. Also `GetBusStopDetails` uses `/settings/busstop/...` vs backend `/settings/busStop/...` (case only; Express is case-insensitive by default → likely works, unverified).
10. **§4.3 additional endpoint mismatch:** `GetBus` calls `GET /bus?number=` but the backend only exposes `GET /api/bus/details/:busStopCode/:serviceNo`; `GetBusStopList` calls `/busstops` without the required `code` query (backend would 500). Both functions are unused.
11. **§4.3 tracking payload shape:** backend `GET /settings/busStop/details/...` returns items `{ busStopCode, busService, tracked }` (`Backend/routes/api/settings.ts:416-420`), while `TrackingOverlay`'s `ITrackingBusDetailsData` expects `isTracked` → switch always falls back to its `true` default.
12. **§4.3/§7 dual Redux:** legacy reducers/actions are not part of the store at all (rootReducer combines only the slices; legacy files are unreferenced) — not merely "check which one a screen imports"; nothing imports them.
13. **§4.3 settings slice:** `settingsSlice` is registered in the store but its `updateSettings`/`removeSettings` actions are never dispatched; `busStopsSlice.getSettings` is only used by its test and reads the wrong response shape (`settings.Settings.GoingOut` vs `settings.settingsSchema.goingOut`).
14. **§4.4 jest setup:** config lives in `Frontend/jest.config.js` (`jest-expo` preset, `testEnvironment: "node"`, setup files `@testing-library/jest-dom/extend-expect` + `__mocks__/@react-native-async-storage/async-storage.js`); `app/api/__mocks__/api.ts` mocks the API module for component tests. `busStopsSlice.test.ts` asserts an older slice shape (`GoingOut[123].Buses[456]`) that does not match the current slice implementation (whether it currently fails is unverified — tests not run).
15. **§5 auth flow detail:** `SignIn` opens `${BACKEND_API}/auth/facebook` in `expo-web-browser`; the token comes back via the `url` event parser (`token=…` up to `#_=_`) and is stored in AsyncStorage + Redux `home` slice.

## 8. Unverified / couldn't check (no shell)

- Whether the case-differing `/settings/busstop/...` path matches at runtime (assumed yes via Express default case-insensitivity).
- Whether the existing Jest suites currently pass (not run; several tests look stale: `busStopsSlice.test.ts` shape, `GoingOut/GoingHome` tests render `useSelector` screens without a Redux Provider).
- Native/Detox behaviour and actual runtime of the deep link (Expo dev-client `exp+yasgba://` vs `app.json` scheme `yasgba`).
