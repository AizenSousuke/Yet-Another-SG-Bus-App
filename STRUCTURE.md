# STRUCTURE.md — YASGBA codebase map

> **YASGBA** = *"Yet Another SG Bus App"* — an ad-free, personal-use Android app for
> Singapore public transport. All live bus data comes from the **LTA DataMall API**.
> Features: location-sorted nearest bus stop, saved "Going Out" / "Going Home" bus
> stops, bus tracking (partially stubbed), and Facebook login to sync settings.
>
> This file is the canonical map of the repo. Original draft: coordinator reads.
> **Swarm-verified 2026-12-09**: four workers (backend API, backend data, frontend,
> tooling/tests/deploy) read every file in their area; corrections from their reports
> (`.swarm/backend-api.md`, `.swarm/backend-data.md`, `.swarm/frontend-app.md`,
> `.swarm/tooling-tests-deploy.md`) are applied below and summarized in §10.
> Items marked *(unverified)* need a running server/test — no shell was available.

---

## 1. Tech stack (MERN variant)

This is a MERN-style monorepo where the "R" is **React Native (Expo)**, not React on the web.

| Layer | Technology |
|---|---|
| Runtime | Node.js 18.18 (root `engines`; CI pins 18.15), Yarn 1.x (a `yarn.lock` per package; root `.npmrc`: `legacy-peer-deps=true`) |
| Backend | Express 4 + TypeScript (`ts-node`/`nodemon` in dev), Passport (Facebook), `express-session`, JWT issued at signin but **not verified** — auth looks the token up in the DB (see §3.1) |
| Database | MongoDB via **Prisma 6 for all active routes** (8 models). Mongoose 6 remains only as the startup connection in `db.ts`; every Mongoose model file is commented-out dead code (see §3.3) |
| Frontend | Expo SDK 50, React Native 0.73.6, React 18.2, TypeScript, React Navigation 5 (stack + bottom-tabs), Redux Toolkit + `redux-persist` (AsyncStorage), axios |
| Native/maps/location | `expo-location`, `react-native-maps`, `expo-dev-client`; dev builds via `expo run:android` / EAS (`eas.json`) |
| Testing | Backend: Jest + ts-jest + Supertest (+ `mongodb-memory-server` replSet). Frontend: Jest-Expo + React Native Testing Library, Detox E2E. Several suites are stale/broken post-Prisma-migration (see §3.4, §10) |
| Deploy | `Procfile` is **stale** (points at nonexistent `Backend/server.js`; tsconfig emits to `dist/`). README notes hosting moved Heroku → Render (backend) |

---

## 2. Repository tree (annotated)

```
dev-nik-ai/                        repo root
├── package.json                   root orchestrator scripts (see §6 — backend ones are broken)
├── yarn.lock                      root deps (concurrently only)
├── Procfile                       STALE: web: node ./Backend/server.js (no such file/build)
├── README.md                      setup/runbook, screenshots, TODO/known issues
├── STRUCTURE.md                   ← this file
├── AGENTS.md                      agent rules: worktree per feature, MR flow, NO auto-commit
├── .swarm/                        swarm-verification partials (2026-12-09), merged into this file
├── workspace.code-workspace       VS Code workspace file (single folder ".")
├── Backend/                       Express + TS API  (port 8080)
│   ├── server.ts                  entry: middleware, Passport/Facebook, route mounts, listen
│   ├── db.ts                      Mongoose connect (mongoURI from env or `config`); logs raw URI ⚠️
│   ├── docker-compose-mongo.yml   local Mongo (replica set) for transactions/Prisma
│   ├── init-mongo.sh              replica-set rs.initiate helper
│   ├── jest.config.js             ts-jest, global Prisma test setup/teardown
│   ├── tsconfig.json, package.json, yarn.lock   (no name/version/engines; outDir dist/, strict off)
│   ├── classes/                   PrismaSingleton.ts (exports shared PrismaClient; old class commented out),
│   │                              StandardAPIResponse/Error (unused field-only classes)
│   ├── interfaces/                IUser (active but unused)
│   ├── middleware/                auth.ts (DB token lookup — the only guard in use) (+ auth.test.ts);
│   │                              isLoggedIn.ts (DEAD CODE, never imported)
│   ├── models/                    ALL Mongoose schemas commented out (dead); BusStopBuses.ts is a live TS type
│   ├── prisma/                    Prisma schema-per-model files (8 models) + seed.ts (see §3.3)
│   ├── routes/api/                auth(7), users(3), settings(8), busstops(5), busroutes(3), busservices(1), bus(1), admin(2)
│   ├── tests/                     prisma-environment-setup/teardown (global Jest hooks — teardown likely broken)
│   └── util/                      Util (delay only), ErrorUtil (CatchError), TestUtility (Mongoose-era test helper)
└── Frontend/                      Expo / React Native app
    ├── index.js                   TRUE entry: Redux Provider + PersistGate + registerRootComponent
    ├── App.tsx                    component inside index.js: token load/expiry, deep-link login, contexts, nav stack
    ├── app.json, eas.json, babel/metro/webpack configs  (webpack.config.js needs undeclared @expo/webpack-config)
    ├── android/                   native Android project (generated; package com.onemanstudio.yasgba)
    ├── assets/, __mocks__/ (AsyncStorage mock), eas-hooks/ (stale — references nonexistent profiles/configs)
    ├── e2e/                       Detox specs + jest.config.js
    └── app/
        ├── api/api.ts             axios client + every backend call (see §4.3; contains dead/mismatched calls)
        ├── classes/               UserData (dead legacy only), SettingsData (unused), Enums (Direction)
        ├── components/            Home, TabNavigator, BusStop*, BusDetails, BusInformation,
        │                          BusLocation, TrackingOverlay (toggle stub), OptionsOverlay, TrackingBusDetails, …
        ├── context/               AuthContext, SettingsContext (legacy JS — still ACTIVELY consumed)
        ├── hooks/                 useLocalStorage.js (unused, broken in RN)
        ├── interfaces/            ISetting, IBusStopSetting, IHeaders
        ├── redux/                 store.ts (persisted; 3 Toolkit slices ONLY — legacy actions/reducers are dead code)
        ├── screens/               GoingOut, GoingHome, Search, LocationModal, BusStopDetails (unregistered stub)
        └── __Tests__/             Components/ + Screens/ Jest snapshot tests
```

3 separate `yarn.lock` files (root, `Backend/`, `Frontend/`) — install in each.

---

## 3. Backend deep dive

### 3.1 Entry & middleware — `Backend/server.ts`
- Express app on `process.env.PORT || 8080`; listens only when `NODE_ENV !== "test"`; `module.exports = app` for Supertest.
- Async IIFE awaits `connectDB()` (Mongoose) **unconditionally** before listen — even though every active
  route uses Prisma, boot still requires a working Mongoose/Mongo connection (`db.ts` exits process on failure).
- Middleware in order: `express.json()` → `express-session` (no `store` → default in-memory `MemoryStore`;
  secret: `env jwtSecret` ?? `config.get("jwtSecret")`) → `cookie-parser` → permissive `cors()` →
  `passport.initialize()` → `passport.session()`. No error-handling middleware, helmet, or rate limiting.
- **FacebookStrategy** (`server.ts:66–143`): look up Prisma `User` by **email AND socialId**; if new, create
  with `password: ""`, `name: profile.name.givenName`; on every login update `token`, `refreshToken`,
  `tokenExpiryDate` (now + `TOKEN_EXPIRY_DAYS` days; default value *unverified* — config is gitignored).
  `serializeUser` stores the whole user object in session; `deserializeUser` re-fetches by email.
  Config read as direct properties (`config.FACEBOOK_APP_ID` etc.), not `config.get(...)`.
- HTTPS self-signed block is commented out (README "Known issues": FB login needs http↔https config flips).
- Prisma access: shared `PrismaClient` instance exported from `classes/PrismaSingleton.ts`
  (global-cached outside production, `log: ["error","warn"]`); the old singleton class is commented out (lines 1–31).

**Auth model (verified, differs from JWT intuition):** `middleware/auth.ts` does **not** verify JWT signatures
(the `jwt.verify` block is commented out). It reads the `x-auth-token` header, looks it up as
`prisma.user.findUnique({ where: { token } })`, and checks `tokenExpiryDate > now`; sets `req.user` to the
full Prisma user. JWTs signed in `POST /api/auth/signin` / `POST /api/users` are merely stored as `user.token`.
Only **10 endpoints are guarded**: `GET /api/auth/`, all 8 `/api/settings*`, `PATCH /api/admin/setAdmin`.
Facebook routes use Passport instead. `middleware/isLoggedIn.ts` is dead code (never imported).

### 3.2 Routes (mounted in `server.ts`) — 30 endpoints under `/api` + root health route

| Mount | Endpoints (verified) | Auth |
|---|---|---|
| `/api/auth` (7) | `GET /test`, `GET /`, `GET /facebook`, `GET /facebook/callback` (302 → `FRONTEND_LINK?token=…`), `GET /checkTokenExpiry` (always 200 `{expired}`), `GET /logout`, **`POST /signin`** (validates `{Email, Password}`, bcrypt, JWT `expiresIn 36000000`, stores as `user.token`) | `GET /` only (auth middleware); FB routes via Passport |
| `/api/users` (3) | `GET /`, `POST /` (gravatar + bcrypt, JWT 1h), `DELETE /?email=` | **none** |
| `/api/busstops` (5) | `GET /?code=` (code required → 500 if missing), `GET /search?term=`, `GET /nearest?latitude=&longitude=[&maxDistance=]` (`$geoNear`, fallback `config.MAX_DISTANCE_IN_METRES`), `GET /:code` (**proxies LTA BusArrivalv2**, not DB), `POST /` (Prisma create, `location:{Longitude,Latitude}`) | none |
| `/api/busroutes` (3) | `GET /:serviceNo/:busStopCode`, `GET /:serviceNo`, `GET /` — all Prisma, ordered by distance | none (`POST /update` commented out) |
| `/api/busservices` (1) | `GET /` (Prisma `findMany`) | none (`POST /update` commented out) |
| `/api/bus` (1) | `GET /details/:busStopCode/:serviceNo` → LTA BusArrivalv2 (serviceNo segment required despite comment) | none |
| `/api/settings` (8) | `GET /` (**200 `{settings:null}` when empty**, not 404), `PUT /update/all` (upsert whole sets), `PUT /update` (add one code), `PUT /remove`, `DELETE /delete`, `GET /busStop/details/:direction/:code` (nested include; builds `{busStopCode, busService, tracked}`), `POST /update/direction/code/track`, `POST /update/direction/code/untrack` (both **only act for GoingOut** — GoingHome is a no-op 200) | **all** `authMiddleware` |
| `/api/admin` (2) | `GET /` → `{msg:"Ok"}`, `PATCH /setAdmin` (body `{Email, IsAdmin}`) | PATCH only — but checks `req.user.IsAdmin` vs Prisma field `isAdmin` → **always 403** *(likely bug, unverified at runtime)* |
| `/` | `GET /` → `"Server is on port %s"` | – |

⚠️ Likely bug: `GET /api/auth/` reads `req.user.UserId` (`auth.ts:25`) but the middleware sets a Prisma user
whose PK is `id` → likely 500 *(unverified at runtime)*. `settings.ts` imports `Direction` from
`Frontend/app/classes/Enums` (backend→frontend source import). Several settings handlers lack try/catch.
Shared shapes `StandardAPIResponse`/`StandardAPIError` and `Util.delay` exist but the two classes are **unused**.

### 3.3 Data layer — Prisma active, Mongoose dead (verified)
- **Prisma 6** (`Backend/prisma/`): `schema.prisma` = generator (`prismaSchemaFolder` preview) + datasource
  `mongodb` via `env("DATABASE_URL")`. **8 models, one file each**: `User` (unique email/socialId/token,
  `settingId` scalar *not* wired to its relation), `Setting` (1:1 User, unique `userId`), `SettingSchema`
  (goingOut/goingHome relations named `SettingsGoingOut/Home`; denormalized `userId`), `BusStop`
  (`location` is `Json`), `BusService` (**no unique on `(serviceNo, direction)`**), `BusRoute` (relation via
  business key `busStopCode`, cascade delete; no unique on `(serviceNo, busStopCode)`), `BusStopService`
  (join table, `@@unique([busStopSettingId, busServiceId])`), `BusStopSetting` (`@@unique([busStopId, userId])`,
  cascades). All IDs: ObjectId strings.
- **Seed** (`prisma/seed.ts`): full refresh — fetch BusStops/BusServices via helpers in `routes/api/admin.ts`
  and BusRoutes via `routes/api/busroutes.ts` (LTA pagination: `$skip` 500 ×2 parallel, 100ms delay), then in
  **one 10-minute interactive transaction**: `deleteMany` all three collections (cascade may wipe saved user
  `BusStopSetting`s — *inferred, unverified*), create the `2dsphere` index on `busStop.location` itself
  (`$runCommandRaw`, lines 44–52 — the README mongosh step is now only a fallback; the seed's own comment is
  stale), then `createMany`. **Not upsert.**
- Scripts (`Backend/package.json`): `yarn generate` / `yarn db` concat `prisma/*.prisma` →
  `tmp/schemaCombined.prisma` (the schema-folder preview is effectively unused by the scripts), `yarn seed`
  (`ts-node prisma/seed.ts`). ⚠️ Unix-only (`rm -rf`/`cat`) — Git Bash/WSL on Windows.
- **Mongoose**: `db.ts` connects (`env mongoURI` ?? `config.get("mongoURI")`, **logs the raw connection
  string** — credential leak risk) but **0 active models**: `models/User.ts`, `Settings.ts`,
  `DataMall/{BusStop,BusRoutes,BusServices}.ts` are 100% commented out; `models/BusStopBuses.ts` is a plain
  TS interface/class used as a type by `settings.ts`. `interfaces/IUser.ts` mirrors Prisma User but is unused.
- Local DB: `docker-compose-mongo.yml` (mongo + replicaSet, port 27017) + `init-mongo.sh` (`rs.initiate`).

### 3.4 Backend tests (Jest + ts-jest) — several stale/broken *(reasoned from source, not run)*
- Global setup (`tests/prisma-environment-setup.ts`): in-memory 2-node replica set, rewrites `DATABASE_URL`,
  shells out Unix `rm`/`cat` + `prisma db push`, fire-and-forget `prisma generate` (unawaited race), seeds
  `test@example.com`. Teardown destructures `{prisma, mongod}` that Jest never forwards from globalSetup →
  **likely broken**.
- `routes/api/{auth,admin,busstops,settings}.test.ts` + `middleware/auth.test.ts`: auth suite uses undefined
  `UserModel`; busstops seeds via dead Mongoose `BusStop`; auth middleware test mocks dead Mongoose `User`;
  settings suite's Mongoose half is commented (active tail expects stale 404 vs route's 200); admin suite mocks
  auth with `{IsAdmin:true}`, masking the `isAdmin` bug. `models/Settings.test.ts` is **entirely commented out**
  (Jest "no tests" failure). No tests for `users`, `bus`, `busroutes`, `busservices`, `isLoggedIn`.
- Run all: `yarn test` = `jest --watch --all --detectOpenHandles` — ⚠️ watch mode never exits; one-shot:
  `npx jest --watchAll=false` (Backend only reliably green after fixing the above).

### 3.5 Backend config (never committed — gitignored `*\config`, `.env*`; directory absent in this checkout)
`Backend/config/default.json` keys (README example verified against code grep): `mongoURI`, `jwtSecret`,
`LTADataMallAPI`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_CALLBACK_URL`, `FRONTEND_LINK`,
`TOKEN_EXPIRY_DAYS`, `MAX_DISTANCE_IN_METRES`. Code reads `FACEBOOK_*`/`FRONTEND_LINK`/`MAX_DISTANCE_IN_METRES`
as direct `config.X` properties, the rest via `config.get(...)`. Env-only: `DATABASE_URL` (Prisma), `PORT`,
`NODE_ENV`. Env var casing is inconsistent (`mongoURI`, `jwtSecret`, `LTADataMallAPI` camelCase).
Without `Backend/config/` the `config` package fails at import.

---

## 4. Frontend deep dive

### 4.1 Entry, startup & navigation
- **True entry is `Frontend/index.js`**: Redux `<Provider>` + `<PersistGate>` + `registerRootComponent` →
  `App.tsx` → legacy `AuthProvider`/`SettingsProvider` → `NavigationContainer` → stack: **Home** (header hidden;
  renders bottom tabs Going Out/Going Home internally), **Search**, **Location** (`LocationModal`, transparent card,
  header still shown). Search/Location refresh settings on `beforeRemove`.
- Startup effect: logs Expo extra, registers `Linking` url listener, `_loadToken()` — token from AsyncStorage
  under `process.env.TOKEN ?? extra.TOKEN`, expiry-checked via `CheckTokenExpiry`; expired → clear + toast.
  ⚠️ Token-key fragility: App stores under `extra.TOKEN` but the axios interceptor reads `process.env.TOKEN ?? "TOKEN"`
  (`api.ts:36`) — consistent only because README's `extra.TOKEN` is literally `"TOKEN"`.
- `_getData` → `GetSettings`, hydrates slices (`addBusStopBus` per saved stop). Nuance: `_loadSettings` fetches
  only when direction arrays are `null`, but slice initial state is `[]` → cold start normally relies on redux-persist.
- Deep link: only runtime `url` events parsed (`token=…#_=_`); **no `getInitialURL()`** → cold-start links dropped.
- Legacy contexts are **still actively consumed** (Home, TabNavigator, BusStopListPureComponent, OptionsOverlay),
  unlike legacy Redux (dead, see §4.3).

### 4.2 Screens & components
- Screens: `GoingOut`/`GoingHome` (saved lists; `home.isLoading` is never set → refresh spinner inert),
  `Search` (local state + `SearchBusStop`), `LocationModal` (expo-location + `react-native-maps`, nearby list),
  `BusStopDetails` (**unregistered stub**, never imported).
- Components: `Home` (logout/login shell, `resetStore` + purge on logout), `TabNavigator`,
  `BusStop` (arrival list per stop), `BusStopSaved` (card; hosts overlays), `BusStopListPureComponent`
  (class component; add-to-GoingOut/Home via `AddCodeToSettings`), `BusDetails` (service row → modals),
  `BusInformation` (Info/Route tabs), `BusLocation` (map), `Table` (first/last bus), `SearchButton`/`LocationButton`
  (floating actions), `common/ModalAdder`, `TrackingOverlay` (**toggle is a stub that only logs**; expects
  `isTracked` while backend returns `tracked` → switch always defaults true), `OptionsOverlay` (Track/Delete),
  `TrackingBusDetails`. Overlay modules keep the `ComponentName/index.ts` barrel pattern.
- Classes/interfaces: `Enums.Direction` (`GoingOut`|`GoingHome` string enum), `ISetting`/`ISettingsSchema`,
  `IBusStopSetting`, `IHeaders`; `UserData` (dead legacy only), `SettingsData` + `useLocalStorage.js` (unused/broken in RN).

### 4.3 State & API client
- **Redux is 100% Toolkit slices** (`store.ts`: persist `root` v1 over AsyncStorage + logger; rootReducer combines
  only `home`, `busStop`, `settings`). `homePage`: `loggedIn`, `setToken`, `signIn` thunk. `busStops`:
  `addBusStopBus`, `removeBusStopBus`, `emptyBusStop` (+ test-only `getSettings` reading the wrong payload shape).
  `settingsSlice` is registered but **its actions are never dispatched**. `resetStore` action wipes state on logout.
  ⚠️ **Legacy `redux/actions/*` + `reducers/{user,settings,busStop}Reducer` are dead code** — not in the store,
  imported by nothing except each other. (Draft earlier said "check which one a screen imports" — verified answer: slices only.)
- **API client** (`app/api/api.ts`): axios instance, `baseURL = env BACKEND_API ?? extra.BACKEND_API`; interceptor
  injects `x-auth-token` from AsyncStorage. Verified mapping:
  - ✅ Working: `GetBusStopByCode` (`/busstops?code=`), `GetBusStop` (`/busstops/:code`), `GetNearbyBusStop`,
    `SearchBusStop`, `GetBusRouteData(+WithBusStopCode)`, `GetSettings`, `AddCodeToSettings`, `RemoveCodeFromSettings`,
    `SaveSettings` (only called from commented-out code), `SignIn` (FB OAuth browser), `LogOut`, `CheckTokenExpiry`.
  - ❌ `TrackBusAtBusStop` posts to **`/setting/...` (singular)** vs backend `/api/settings/...` — confirmed mismatch;
    also **never called** (TrackingOverlay is a stub).
  - ❌ `GetBus` calls `GET /bus?number=` — **no such backend route** (only `/bus/details/:busStopCode/:serviceNo`); unused.
  - ❌ `GetBusStopList` calls `/busstops` without required `?code=` (backend 500s); unused.
  - ⚠️ `GetBusStopDetails` uses `/settings/busstop/...` vs backend `/settings/busStop/...` (case only; Express is
    case-insensitive by default → likely works, *unverified at runtime*).
- Config: `Frontend/app.config.js` is **gitignored and absent in this checkout** (README wrongly says
  `app.config.json`): `extra: { TOKEN, BACKEND_API (dev: http://10.0.2.2:8080/api), MAPBOX, MAX_DISTANCE_IN_METRES }`.
  `MAPBOX` is a **dead key** — no code reads it. `app.json` defines name/slug/scheme `yasgba`, package `com.onemanstudio.yasgba`.

### 4.4 Frontend tests & builds
- Unit: Jest-Expo (`Frontend/jest.config.js`: node env, AsyncStorage manual mock auto-applied + listed again in
  setup files — redundant; coverage collects only `*.{js,jsx}` so TS is excluded). Inventory: 7 snapshot tests in
  `app/__Tests__/{Components,Screens}` + `app/api/__mocks__/api.ts` mock + 2 slice tests. `busStopsSlice.test.ts`
  asserts an older slice shape (may fail — *unverified*); GoingOut/GoingHome tests render `useSelector` screens
  without Provider (likely stale). No tests for Search/LocationModal/overlays/settingsSlice.
- E2E: Detox (`e2e/homeScreen.e2e.js` asserts `header` testID exists), 7 configurations in `package.json`
  (stale bits: `ios.sim.debug` → old `bin/Exponent.app`; `detoxtest` script points at nonexistent `android.emu.mac`).
- Builds: `yarn build-development` (Expo run:android dev-client), EAS profiles `development/preview/production`
  in `eas.json` (but `e2etest` + eas-hooks reference nonexistent `test` profiles — stale). `production` script
  misuses `cross-env` with no child command; `build-release` is Windows-cmd-only (`set`); `build-old`/`eject` dead
  (retired in SDK 50); `webpack.config.js` requires undeclared `@expo/webpack-config`. Dev loop needs
  `adb reverse tcp:8080 tcp:8080` or the app gets "Network Error" (root `yarn frontend` does it twice — harmless).

---

## 5. Cross-cutting flows

1. **Data ingestion:** LTA DataMall API → helpers in `routes/api/admin.ts` + `busroutes.ts` → `prisma/seed.ts`
   (delete-all + createMany, creates 2dsphere index) → MongoDB. Weekly refresh scheduled refresh is a README TODO.
2. **Live arrival info:** app → `GET /api/bus/details/:busStopCode/:serviceNo` or `/api/busstops/:code` →
   backend proxies LTA BusArrivalv2 with `AccountKey`. Routes/services/stops reads hit Prisma.
3. **Nearest stop:** app GPS → `GET /api/busstops/nearest` (`$geoNear`, `MAX_DISTANCE_IN_METRES` fallback 300 in README example).
4. **Auth:** FB OAuth in browser → backend Passport → redirect `FRONTEND_LINK …?token=<stored token>` → app stores
   token in AsyncStorage + Redux `home` slice → `x-auth-token` header → backend DB token lookup + expiry check →
   settings (GoingOut/GoingHome stop codes) sync per user in Mongo via Prisma.

---

## 6. Root tooling, CI, scripts

- **Root `package.json`** (name `yasgba`, **no `private` field**, Node 18.18; `"main": "\\backend\\server.js"` — stale
  Windows path): scripts `start`, `backend`, `frontend`, `frontend-production`, `emulator` (**dead** —
  `Frontend/config/` doesn't exist), `testbackend`, `testfrontend`, `test`, `postinstall`.
  ⚠️ **Root `yarn start` / `yarn backend` are broken**: they run `nodemon server.js`, but `Backend/` has only
  `server.ts` (no `server.js`, no `dist/`). Working backend entry: **`cd Backend && yarn start`**
  (`cross-env NODE_ENV=development yarn nodemon server.ts`). `Backend start-online` (`node server.js`) and the
  `Procfile` are stale for the same reason (tsconfig would emit `dist/server.js`). Nearly all root scripts use
  lowercase `cd backend`/`cd frontend` (only `postinstall`'s Backend half is correct-case) — fine on Windows,
  broken on case-sensitive filesystems.
- **CI:** `.github/workflows/main.yml` (only workflow) — Detox E2E on **self-hosted** runner, triggered **only** on
  push to `dev-nik/feature/deploy-to-android`; Node **18.15** (vs engines 18.18); `cd frontend && yarn install &&
  npx detox build/test -c android.emu.release`. Internally inconsistent: lowercase `frontend` needs a
  case-insensitive FS while the Detox android build uses Windows `.\gradlew`; no emulator provisioning step.
- `.gitignore`: `*\config` (Windows backslash — git treats `\` as escape; effectively matches `*config`),
  `.env*`, `Frontend/app.config.js`, `/node_modules`, coverage, `.history`; plus per-package `.gitignore`s.
  `.gitattributes`: Git LFS for `*.app`. Local-only files absent in a fresh checkout: `Backend/config/`,
  `Frontend/app.config.js` — without them backend import fails and frontend `BACKEND_API`/`TOKEN` are `undefined`.

## 7. Known quirks & gotchas

- **Prisma-only persistence; Mongoose is vestigial** (startup connect + commented-out models + stale test helpers).
  `db.ts` even logs the raw connection string. Session uses in-memory `MemoryStore`.
- **Auth is DB token lookup, not JWT verification**; `isLoggedIn.ts`, legacy Redux, `UserData`/`SettingsData`,
  `useLocalStorage`, `BusStopDetails` screen, `StandardAPI*` classes are all dead code (verified by grep/read).
- **Frontend dead/mismatched API calls**: `TrackBusAtBusStop` (singular `/setting`, never called, overlay stub),
  `GetBus` (no backend route), `GetBusStopList` (missing `?code=`).
- **Broken root scripts** (`server.js` targets, lowercase dirs, dead `emulator`), **stale deploy** (Procfile,
  `start-online`, eas-hooks referencing nonexistent profiles/configs, `Frontend/Dockerfile` arm64-only experiment).
- **Stale tests**: Backend suites referencing dead Mongoose models/`UserModel`, fully-commented
  `models/Settings.test.ts`, likely-broken global teardown, Unix-only global setup; Frontend slice/screen tests
  asserting old shapes. Watch-mode `yarn test` scripts in both packages (one-shot: `npx jest --watchAll=false`).
- **Seed cascade risk**: delete-all refresh + `onDelete: Cascade` may wipe saved user settings *(inferred, unverified)*.
- Extensive `console.log` throughout backend/frontend (pre-existing style — don't add more in new code).
  Backend→frontend import (`settings.ts` importing `Direction` from `Frontend/`) is an existing coupling to be aware of.

## 8. Runbook (corrected from README)

```bash
# 1) Backend config: create Backend/config/default.json (+ test.json = {}) — see §3.5; set DATABASE_URL for Prisma
# 2) Frontend config: create Frontend/app.config.js (JS, not .json) from README snippet — see §4.3
yarn install                                   # root postinstall installs Backend + Frontend too
# DB (preferred — replica set auto-initiated):
docker compose -f Backend/docker-compose-mongo.yml up -d
# (README's bare `docker run … --replSet` never runs rs.initiate — Prisma transactions need it)
cd Backend && yarn generate && yarn db && yarn seed   # seed itself creates the 2dsphere index
cd Backend && yarn start                       # ⚠️ root `yarn backend`/`yarn start` target missing server.js
yarn frontend                                  # adb reverse + Expo dev-client on Android emulator
```

## 9. Provenance

Draft written by the coordinator from direct reads. On 2026-12-09 the owner chose
"Both: local now + swarm later" after the agent shell wedged (Orca CLI unreachable);
the owner then instructed to **skip all Orca shell commands**. A 4-worker native
subagent swarm (backend API, backend data, frontend, tooling/tests/deploy) verified
every area by direct reads only — no shell/git/commands — and wrote partials to
`.swarm/*.md`. Corrections are merged above; do not delete sections, amend with dated notes.

## 10. Swarm verification summary (2026-12-09) — corrections applied

**Backend API** (`.swarm/backend-api.md`): 30 `/api` endpoints + root route mapped; only 10 auth-guarded.
Corrections: `POST /api/auth/signin` (not `POST /`); `PUT /api/settings/update/all` exists (no `PUT /`);
`GET /api/settings` returns 200 `{settings:null}` when empty; `PATCH /api/admin/setAdmin` (not `PATCH /…`);
`GET /api/busstops/:code` proxies LTA (not DB); `isLoggedIn.ts` dead; `authMiddleware` = DB token lookup,
JWT never verified; `PrismaSingleton` exports a client (class commented out); `StandardAPI*` unused.
Flagged likely bugs *(unverified at runtime)*: `GET /api/auth/` `req.user.UserId` vs Prisma `id`;
`PATCH /setAdmin` `IsAdmin` vs `isAdmin` (always 403); track/untrack ignore GoingHome; several handlers lack try/catch.

**Backend data** (`.swarm/backend-data.md`): 8 Prisma models in 7 files + `schema.prisma`; **0 active Mongoose
models** (all commented; `BusStopBuses.ts` is a TS type). Seed = delete-all + `createMany` in a 10-min
transaction and creates the 2dsphere index itself. `models/Settings.test.ts` fully commented; several suites
reference removed models/exports. Config inventory += `DATABASE_URL`, `PORT`, `NODE_ENV`; some keys read as
direct `config.X` properties.

**Frontend** (`.swarm/frontend-app.md`): true entry is `index.js` (Provider+PersistGate). Tracking mismatch
**confirmed** (`/setting` singular, never called, overlay stub, `tracked` vs `isTracked`); also `GetBus` has no
backend route and `GetBusStopList` omits required `?code=` (both unused). Token-storage key fragility
(`extra.TOKEN` vs literal `"TOKEN"`); hydration relies on redux-persist on cold start; no `getInitialURL()`.
Legacy Redux is **dead code** (store is slices-only); `settingsSlice` registered but never dispatched;
legacy contexts still actively consumed. `BusStopDetails` unregistered stub; `useLocalStorage` unused/broken.

**Tooling/tests/deploy** (`.swarm/tooling-tests-deploy.md`): root `yarn start`/`backend` broken (`server.js`
missing; use `cd Backend && yarn start`); pervasive lowercase path bugs + CI Node/OS inconsistencies; `Procfile`
and `start-online` stale (tsconfig → `dist/`); root `emulator` script + README `Emulator.bat` dead
(`Frontend/config/` absent); README `app.config.json` vs actual gitignored `app.config.js` (absent here);
`MAPBOX` dead key; `production`/`build-release`/`build-old`/`eject`/`detoxtest`/`e2e`/`e2etest` scripts
broken/dead; eas-hooks stale; Backend global teardown likely broken (Jest never forwards setup return) and
global setup shells out to Unix `rm`/`cat`; watch-mode tests in both packages.

**Still unverified (needs execution):** all runtime pass/fail states (Jest suites, Detox, EAS), the flagged
likely 500/403 bugs, Express case-insensitive `/busstop` matching + node-config direct-property access at
runtime, seed cascade/index-in-transaction behavior, `cross-env` no-command behavior, Expo `app.config.js`
merge semantics, actual config values (`Backend/config/` absent), and MongoDB `createMany` support in the
installed Prisma build.

## 11. Diagrams (added 2026-12-10)

Mermaid diagrams (rendered by GitHub) summarizing the verified map above. If a diagram and the
prose disagree, the prose in §1–10 wins — diagrams are navigation aids, not a second source of truth.

### 11.1 System architecture

```mermaid
flowchart LR
  app["Expo / React Native app<br/>index.js: Provider + PersistGate<br/>App.tsx: legacy contexts + navigation"]
  apiClient["app/api/api.ts<br/>single axios instance<br/>x-auth-token interceptor"]
  express["Express API :8080<br/>30 endpoints under /api<br/>10 auth-guarded"]
  prisma["Prisma 6<br/>8 models"]
  mongo[("MongoDB<br/>replica set for transactions")]
  lta["LTA DataMall API<br/>BusArrivalv2 + stop/service lists"]
  fb["Facebook via Passport<br/>/api/auth/facebook"]
  seed["yarn seed (seed.ts)<br/>delete-all + createMany<br/>10-min transaction, 2dsphere index"]

  app --> apiClient --> express
  express --> prisma --> mongo
  express -->|"GET /busstops/:code proxy"| lta
  app -->|"OAuth login"| fb --> express
  seed -.->|"fetched via admin/busroutes helpers"| lta
  seed --> prisma
```

### 11.2 Auth & request flow

```mermaid
flowchart TD
  signin["SignIn opens BACKEND_API/auth/facebook<br/>in expo-web-browser"]
  token["token returns via deep-link url event<br/>AsyncStorage + Redux home slice"]
  req["API request<br/>axios interceptor adds x-auth-token"]
  guarded{"Route auth-guarded?<br/>10 of 30: GET /auth, all /settings*, PATCH /admin/setAdmin"}
  mw["authMiddleware<br/>Prisma user.token lookup + tokenExpiryDate check<br/>JWT signature is never verified"]
  pub["public handler<br/>remaining 20 endpoints"]
  ok["handler runs (Prisma)"]
  deny["401 / 403"]

  signin --> token --> req --> guarded
  guarded -->|"no"| pub --> ok
  guarded -->|"yes"| mw
  mw -->|"valid token"| ok
  mw -->|"unknown / expired"| deny
```

### 11.3 Frontend entry & state

```mermaid
flowchart TD
  idx["Frontend/index.js<br/>Redux Provider + PersistGate<br/>registerRootComponent"]
  app["App.tsx<br/>AuthContext + SettingsContext (legacy JS, still active)<br/>+ React Navigation"]
  store["Redux Toolkit store (persisted)<br/>slices: home | busStop | settings"]
  screens["Screens<br/>Home tabs GoingOut / GoingHome, BusStopList, Settings"]
  dead["Dead code - do not extend<br/>redux/actions + legacy reducers<br/>settingsSlice actions never dispatched<br/>UserData, SettingsData, useLocalStorage"]

  idx --> app --> screens
  idx --> store --> screens
  dead -.->|"not wired into the store"| store
```

### 11.4 Git workflow (AGENTS.md) - how this change was produced

```mermaid
flowchart LR
  feat["One feature<br/>= one branch = one git worktree"]
  impl["Implement + verify<br/>inside the worktree only"]
  ask{"STOP and ask user<br/>Ready to commit?"}
  commit["Commit (Conventional Commits)<br/>+ push the branch"]
  mr["Open PR / MR<br/>base = repo default branch"]
  review["Review<br/>never merge your own MR"]
  clean["After merge<br/>remove worktree + branch"]

  feat --> impl --> ask
  ask -->|"approved"| commit --> mr --> review --> clean
  ask -->|"not yet"| impl
```
