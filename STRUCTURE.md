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
│   ├── docker-compose-mongo.yml   single-node replica-set Mongo (pinned 8.0, loopback, named volume, mongo-init service)
│   ├── init-mongo.sh              run by mongo-init service: rs.initiate (127.0.0.1 member) + wait for PRIMARY
│   ├── jest.config.js             ts-jest, global Prisma test setup/teardown
│   ├── tsconfig.json, package.json, yarn.lock   (no name/version/engines; outDir dist/, strict off)
│   ├── classes/                   PrismaSingleton.ts (exports shared PrismaClient; old class commented out),
│   │                              (former unused response-shape classes deleted in G11 — see §13)
│   ├── interfaces/                IUser (active but unused)
│   ├── middleware/                auth.ts (DB token lookup — the only guard in use) (+ auth.test.ts);
│   │                              isLoggedIn.ts (DEAD CODE, never imported)
│   ├── models/                    ALL Mongoose schemas commented out (dead); BusStopBuses.ts is a live TS type
│   ├── prisma/                    Prisma schema-per-model files (8 models) + seed.ts (see §3.3)
│   ├── routes/api/                auth(7), users(3), settings(8), busstops(5), busroutes(3), busservices(1), bus(1), admin(2)
│   ├── tests/                     prisma-environment-setup/teardown (global Jest hooks — teardown likely broken)
│   └── util/                      Util (delay only), ErrorUtil (CatchError), TestUtility (Mongoose-era test helper),
│                                  logger (pino, redacted), envelope (msg/error/requestId), pagination (limit/offset/sort/order)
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

**Auth model (G14 — opaque hashed tokens):** `middleware/auth.ts` SHA-256-hashes the presented
`x-auth-token` header and looks it up in `AuthToken` (`Backend/prisma/authtoken.prisma`, include user,
check `expiresAt`); sets `req.user` + `req.authToken`. `Backend/util/tokens.ts` issues random 32-byte
secrets and stores only their hash (`issueToken`/`verifyToken`/`revokeToken`/`rotateToken`, expiry from
`TOKEN_EXPIRY_DAYS` env → config → 1 day). Signin, register (`POST /api/users`) and the Facebook callback
issue opaque tokens via that util — response shape `{token}` is unchanged, so the FE (opaque strings in
`x-auth-token` / `{code}`→`{token}` exchange) needs zero changes. `POST /auth/refresh` rotates (revoke +
issue; FE auto-refresh is out of scope), logout revokes the presented token, `checkTokenExpiry` does the
hashed lookup. Passwords are Argon2id (legacy bcrypt hashes are rehashed on successful login; accounts
with `password: ""` — Facebook users — get a generic 401 before any compare). **Migration impact:**
legacy plaintext `User.token` values are rejected with no fallback — every existing session must re-login;
the `User.token`/`refreshToken`/`tokenExpiryDate` columns remain but receive no credential writes (logout
only nulls the legacy token). JWT signing/verification is removed from auth paths (the `jsonwebtoken`
dependency is left installed, unused). Only **10 endpoints are guarded**: `GET /api/auth/`, all 8
`/api/settings*`, `PATCH /api/admin/setAdmin`. Facebook routes use Passport instead.
`middleware/isLoggedIn.ts` is dead code (never imported).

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
Shared response shapes are the `util/envelope.ts` helpers (`sendError`/`sendList`, additive `{msg, error, requestId}`; see §13 G11 note) and `Util.delay`; the former field-only response-shape classes were deleted in G11.

### 3.3 Data layer — Prisma active, Mongoose dead (verified)
- **Prisma 6** (`Backend/prisma/`): `schema.prisma` = generator (`prismaSchemaFolder` preview) + datasource
  `mongodb` via `env("DATABASE_URL")`. **8 models, one file each**: `User` (unique email/socialId/token,
  `settingId` scalar *not* wired to its relation), `Setting` (1:1 User, unique `userId`), `SettingSchema`
  (goingOut/goingHome relations named `SettingsGoingOut/Home`; denormalized `userId`), `BusStop`
  (`location` is `Json`), `BusService` (**no unique on `(serviceNo, direction)`**), `BusRoute` (relation via
  business key `busStopCode`, cascade delete; no unique on `(serviceNo, busStopCode)`), `BusStopService`
  (join table, `@@unique([busStopSettingId, busServiceId])`), `BusStopSetting` (`@@unique([busStopId, userId])`,
  cascades). All IDs: ObjectId strings.
- **Seed** (`prisma/seed.ts`, rewritten 2026-12-10): fetch BusStops/BusServices via helpers in
  `routes/api/admin.ts` and BusRoutes via `routes/api/busroutes.ts` (LTA pagination: `$skip` 500 ×2 parallel,
  100ms delay; helpers now **throw** on fetch errors instead of returning an empty page). **All fetching,
  deduping (by business key), coordinate coercion/validation and orphan-route filtering happen before any
  write**; an empty dataset aborts before touching the DB. **PlannedBusRoutes decision (2026-12-13):** the seed fetches `fetchAllPlannedBusRoutes()` and logs total vs `EffectiveDate <= today` vs future counts only — deliberately no new Prisma model/table and no insertion into live `BusRoute` (a schema migration is a separate decision); any future surfacing must gate on `EffectiveDate <= today`, keeping future-dated rows hidden. The `2dsphere` index is created on collection
  **`BusStop`** (exact case — was `busStop`, a silent no-op bug) via `$runCommandRaw`, outside any
  transaction. Writes are per-collection `deleteMany` + chunked `createMany` (1,000 rows/chunk, each chunk
  its own short transaction) — **no outer interactive transaction** (MongoDB aborts >60s/~1,000-doc
  transactions; the old seed wrapped network fetches + ~40k writes in one). All LTA endpoints use
  **`https://`** (verified 2026-12-10: `http://` returns Akamai 403, `https://` returns 200). Still a wipe-and-reload
  (**not upsert**; cascade may wipe saved user `BusStopSetting`s — *inferred, unverified*), followed by
  `disconnectPrisma()` / exit-code handling via `main().then().catch()`. `import "dotenv/config"` is first
  so `DATABASE_URL`/`LTADataMallAPI` load from `Backend/.env`.
- Scripts (`Backend/package.json`, updated 2026-12-10): Prisma **6.19.0** (latest v6 — per Prisma docs,
  MongoDB support in v7 is not ready; stay on 6.x). Multi-file schema is GA since 6.7, so the schema lives
  natively in `prisma/` (`"prisma": { "schema": "./prisma", "seed": "ts-node prisma/seed.ts" }`):
  `yarn generate` = `prisma generate`, `yarn db` = `prisma db push` (creates collections + unique indexes;
  MongoDB has no Prisma Migrate), `yarn seed` = `prisma db seed`. No more `rm`/`cat` concat — works in
  cmd/PowerShell. `yarn test:integration` runs the singleton CRUD integration test (§3.4).
- **Mongoose**: `db.ts` connects (`env mongoURI` ?? `config.get("mongoURI")`, **logs the raw connection
  string** — credential leak risk) but **0 active models**: `models/User.ts`, `Settings.ts`,
  `DataMall/{BusStop,BusRoutes,BusServices}.ts` are 100% commented out; `models/BusStopBuses.ts` is a plain
  TS interface/class used as a type by `settings.ts`. `interfaces/IUser.ts` mirrors Prisma User but is unused.
- Local DB: `docker-compose-mongo.yml` (single-node replicaSet, pinned `8.0-ubuntu2204`, `hostname: mongodb`,
  loopback-only `127.0.0.1:27017`, named volume `mongo-data`, PRIMARY healthcheck) + a one-off `mongo-init`
  service running `init-mongo.sh` (`rs.initiate` with member `127.0.0.1:27017`, then wait for PRIMARY).
  The init service exists because the 8.0 image's entrypoint starts its initdb temp server **without**
  replication, so `/docker-entrypoint-initdb.d` scripts cannot `rs.initiate` (verified against 8.0.40
  logs, 2026-12-10). No auth (dev-only, loopback-bound). A one-off `mongo-seed` service (`Dockerfile.seed`,
  Node 22 + `prisma generate` baked in, `config/`+`.env` dockerignored) runs `prisma/seed.ts` on every
  `compose up` once Mongo is healthy + init completed, using `directConnection=true` (the RS member
  advertises `127.0.0.1:27017` for the host backend, unreachable in-network); its db name must match
  `DATABASE_URL` in `Backend/.env` and the LTA key interpolates from there. Startup order: `compose up`
  (wait for `mongo-seed` exit 0) → backend → frontend. Skip seeding with
  `docker compose up -d mongodb mongo-init`.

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

> **Boot/env note (2026-12-13, G10/G5):** `Backend/util/env.ts` now zod-validates env at import (fail-fast
> outside test, field names only; `process.env` → legacy `config` fallback) and `server.ts` reads PORT,
> session secret (`SESSION_SECRET` only, distinct from `JWT_SECRET`), CORS origins, Facebook config and
> `TOKEN_EXPIRY_DAYS` from it. `db.ts` `connectDB` is a no-op (Prisma connects lazily; no Mongoose boot gate,
> no URI logging). 404/error handlers return the additive `{msg, error:{code,message}, requestId}` envelope.
> Sessions default to in-memory `MemoryStore` (single-instance dev only); `SESSION_STORE=mongo` + `DATABASE_URL`
> wires `connect-mongo` (lazy, falls back to memory). §3.1/§3.3/§3.5 above predate this for those points.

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
  `useLocalStorage`, `BusStopDetails` screen are all dead code (verified by grep/read); the former response-shape classes were deleted in G11 (§13).
- **Frontend dead/mismatched API calls**: `TrackBusAtBusStop` (singular `/setting`, never called, overlay stub),
  `GetBus` (no backend route), `GetBusStopList` (missing `?code=`).
- **Broken root scripts** (`server.js` targets, lowercase dirs, dead `emulator`), **stale deploy** (Procfile,
  `start-online`, eas-hooks referencing nonexistent profiles/configs, `Frontend/Dockerfile` arm64-only experiment).
- **Stale tests**: Backend suites referencing dead Mongoose models/`UserModel`, fully-commented
  `models/Settings.test.ts`, likely-broken global teardown, Unix-only global setup; Frontend slice/screen tests
  asserting old shapes. Watch-mode `yarn test` scripts in both packages (one-shot: `npx jest --watchAll=false`).
- **Seed cascade risk**: delete-all refresh + `onDelete: Cascade` may wipe saved user settings *(inferred, unverified)*.
- Backend `console.*` was extensive (pre-existing style); G11 (§13) replaced it with the redacted pino logger in `server.ts` and the routes it touched — remaining `console.*` survives only in untouched areas (FE untouched, seed/scripts/tests). Don't add new `console.*` in backend code.
  Backend→frontend import (`settings.ts` importing `Direction` from `Frontend/`) is an existing coupling to be aware of.

## 8. Runbook (corrected from README)

```bash
# 1) Backend config: create Backend/config/default.json (+ test.json = {}) — see §3.5
# 2) Backend env: create Backend/.env (gitignored) with DATABASE_URL for Prisma, e.g. for the host-side
#    backend against the Docker Mongo below:
#      DATABASE_URL="mongodb://127.0.0.1:27017/yasgba?replicaSet=replicaSet&directConnection=true"
#      LTADataMallAPI="<key>"     # seed reads this from env first (config fallback otherwise)
# 3) Frontend config: create Frontend/app.config.js (JS, not .json) from README snippet — see §4.3
yarn install                                   # root postinstall installs Backend + Frontend too
# DB (single-node replica set; mongo-init initiates it, healthcheck gates on PRIMARY):
docker compose -f Backend/docker-compose-mongo.yml up -d --wait
# …or the whole stack in order (Docker → compose incl. mongo-seed → backend → emulator → Expo):
yarn start-local                                     # scripts/start-local.mjs; Ctrl+C stops backend+frontend only
# ⚠️ Switching from the old compose (container-layer data, no volume) to this named volume orphans the
#    old container's data — re-seed after switching. Old container: `docker stop mongodb` first (port clash).
cd Backend && yarn generate && yarn db && yarn seed   # seed itself creates the 2dsphere index on "BusStop"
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
JWT never verified; `PrismaSingleton` exports a client (class commented out); the former response-shape classes were unused (deleted in G11, §13).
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

## 12. Implementation note (2026-12-10) — Prisma/Mongo/seed fixes

Implemented and verified in the `dev-nik/ai/fixing` worktree (see `./prisma/seed.ts`, `classes/PrismaSingleton.ts`,
`docker-compose-mongo.yml`, `tests/prismaSingleton.integration.test.ts`):

- **Prisma 6.5.0 → 6.19.0** (latest v6; v7 MongoDB support not ready per Prisma docs — the
  `package.json#prisma` deprecation warning is a v7-migration notice, harmless on 6.x). Schema-folder
  scripts replace the Unix `cat`/`rm` concat; `prismaSchemaFolder` preview flag removed (GA since 6.7).
- **Singleton tidied in place**: dead class/imports removed, `globalThis` cache, env-based logs, new
  `disconnectPrisma()` wired into `server.ts` (SIGINT/SIGTERM graceful shutdown) and `seed.ts`
  (`main()` pattern). **No `PrismaSingleton` references remain** outside git history.
- **Seed Stage 1**: no outer long transaction — fetch/validate/dedupe first, chunked (1,000)
  `createMany` per collection, 2dsphere index on **`BusStop`** (was `busStop` — case bug made it a no-op
  on a stray empty collection). LTA fetchers now throw on page errors instead of returning `[]`, and all
  LTA endpoints use `https://` (`http://` verified Akamai-403). **Full production seed run 2026-12-10**
  against local Docker DB `yasgbadocker`: first attempt aborted before any writes on the http 403
  (existing counts intact — abort-before-write proven live); after the https fix, completed in ~27s with
  **BusStop=5,210, BusService=805, BusRoute=26,711** (from 5,156/745/25,935). Local-config gotcha:
  a `//` comment line inside `Backend/config/default.json` makes node-config throw — removed locally.
- **Jest global setup fixed**: single-node in-memory replica set (`count: 1`), awaited
  `generate`+`db push` via the schema folder, no post-push `dropDatabase`, setup/teardown share state via
  `globalThis` (Jest never passes globalSetup's return to teardown). New
  `tests/prismaSingleton.integration.test.ts` (**7/7 passing**, `yarn test:integration`): CRUD against a
  temporary seeded DB through the real singleton, unique-index enforcement, `$transaction` commit,
  `$geoNear` after index creation, disconnect/reconnect. Other suites remain stale/broken as in §3.4.
- **Docker verified on a fresh volume** (8.0.40): `up -d --wait` healthy (mongodb PRIMARY member
  `127.0.0.1:27017`, mongo-init exited 0), `db push` created all 8 collections, indexes
  `_id_`, `BusStop_busStopCode_key`, `location_2dsphere` present, `$geoNear` smoke query returned the
  inserted stop. Your pre-existing `mongodb` container was stopped for the test and restarted untouched.
- **`tsc --noEmit`: 11 baseline errors → 10** (zero new; the `auth.ts` missing-`User`-export error fixed
  by proper client generation; remaining 10 are pre-existing stale test files).

## 13. G15 REST redesign note (2026-12-13, Sprint 2 breaking)

New mounts in `Backend/server.ts` (the §3.2 table above predates this and is
kept as the pre-G15 snapshot): `GET|PUT /api/me/settings`,
`POST /api/me/settings/bus-stops`, `DELETE /api/me/settings/bus-stops/:code`,
`POST /api/me/settings/tracked-services`,
`DELETE /api/me/settings/tracked-services/:serviceNo?code=&direction=`,
`DELETE /api/me`, `GET /api/bus-stops/:code/tracked-services?direction=goingOut|goingHome`,
`GET /api/bus-stops/:code/arrivals?serviceNo=`, `POST /api/auth/token/refresh`,
`PATCH /api/admin/users/:id`. Moved handlers live in `routes/api/me.ts` and
`routes/api/bus-stops.ts`; `direction` is `goingOut|goingHome` on the wire
(legacy `GoingOut|GoingHome`/boolean input still accepted server-side).
Removed in the same change: the whole settings mount, the busstops `:code`
arrivals proxy, the bus details router, the set-admin-by-email PATCH, and
delete-user-by-email. Unchanged: busroutes/busservices, busstops `?code=`/
search/nearest/create, users register/list, auth signin/Facebook/exchange.
Token refresh is minimal rotation on the current DB-token model (new token
overwrites `User.token`); the full G14 rotating-refresh design still waits
on Sprint 1. FE calls in `app/api/api.ts` (+ callers, `__mocks__/api.ts`)
were migrated in the same diff; function names were kept, two gained
canonical aliases (`GetBusStopArrivals`, `GetTrackedServices`) now used by
`BusStopSaved`/`BusStopListPureComponent`.

**Newly flagged (not fixed, pre-existing):** `User.socialId` and `User.token` are optional-but-`@unique`;
MongoDB unique indexes are non-sparse, so **only one user document may omit either field** — the second
such user fails with P2002 (caught by the integration test). Production user creation should always set
both, or the schema needs a sparse-index workaround. Stage 2 (separate change): business-key `@@unique`s
(`BusService`, `BusRoute`) + upsert-based seeding to preserve user settings, fetcher extraction.

## 14. Implementation note (2026-12-13) — G11 contract, logging, pagination (Sprint 1, Backend)

- **Response envelope (`Backend/util/envelope.ts`)**: `sendError(res, status, code, message)` →
  `{ msg: message, error: { code, message }, requestId }` (`msg` preserved — the FE reads it;
  `requestId` from `res.locals.requestId`/`req.id`, set by the Sprint-0 request-id middleware, also
  echoed as `X-Request-Id`). `sendList(res, key, rows, total, pagination, {msg?, status?})` →
  `{ [key]: rows, total, pagination: { limit, offset, sort, order }, error: null, requestId, msg? }`
  for the paginated list endpoints below. Existing payload keys (`users`, `services`, `routes`,
  `details`, `data`) keep the same value type/shape when no pagination params are given; the only
  changes are the additive `total`/`pagination`/`error`/`requestId` fields and the universal
  `limit <= 100` cap. The former unused response-shape classes in `Backend/classes/` were deleted
  (zero references; the envelope helpers replace them).
- **Pagination (`Backend/util/pagination.ts`)**: `?limit=` (default **100**, clamped 1..100;
  non-numeric/non-integer → 400 `invalid_pagination`), `?offset=` (default 0, ≥0 else 400),
  `?sort=` (per-endpoint whitelist only — unknown → 400; never interpolated into Prisma `orderBy`
  unchecked), `?order=asc|desc` (default `asc`, case-insensitive). Applied with Prisma
  `take`/`skip`/`orderBy` + a `count` for `total` on: `GET /users` (sort ⊥ `createdAt`;
  whitelist `id,name,email,createdAt,updatedAt`), `GET /busservices/` (`serviceNo`;
  `serviceNo,operator,direction,category,originCode,destinationCode`),
  `GET /busroutes/:serviceNo` and `GET /busroutes/:serviceNo/:busStopCode` (and `GET /busroutes/`,
  same contract; default `distance`; whitelist `distance,serviceNo,busStopCode,stopSequence,direction,operator,wd_firstBus,wd_lastBus,sat_firstBus,sat_lastBus,sun_firstBus,sun_lastBus`),
  `GET /settings/busStop/details/:direction/:code` (its `busRoute` page; default `serviceNo`;
  whitelist `serviceNo,busStopCode,stopSequence,distance,direction,operator`; response key `data`),
  and `GET /busstops/search?term=` (`details` key; `$match`+`$sort`+`$facet` aggregate, default
  `busStopCode`; whitelist `busStopCode,roadName,description,createdAt,updatedAt`).
  `GET /busstops/:code` (single-stop LTA lookup) and `GET /busstops/nearest` (already limited) are
  unchanged. Collection-empty lists now return **200** with an empty array + `total: 0` (the dead
  404-on-empty branches were deleted); creates that returned 201 (`POST /busstops`) stay 201.
  No route paths changed, no legacy response keys removed (Sprint-2 G15 redesign is separate).
- **Logging (`Backend/util/logger.ts`, pino)**: default-exported pino instance; every request gets
  a child logger with `requestId` (`req.log`, attached alongside the Sprint-0 `req.id` middleware;
  completion logged as method/path/status/duration only — no query string or headers).
  Redaction (`[Redacted]`) covers `req.headers.authorization`, `req.headers["x-auth-token"]`,
  `*.token`, `*.password`, `*.AccountKey`, `*.secret`, `*.code` (auth codes) and case variants —
  via pino redact paths **plus** a formatter that deep-redacts plain objects at any depth,
  case-insensitively (so `**` nesting and `Token`/`PASSWORD` spellings are covered; `busStopCode`
  is unaffected). `console.*` was replaced with logger calls in `server.ts` and the touched routes
  (`users`, `busservices`, `busroutes`, `busstops` search, settings details) — error logs carry
  `errMessage` only, never tokens/secrets. Level: `LOG_LEVEL` env, else `silent` under
  `NODE_ENV=test`, else `info`.
- **Verified (2026-12-13)**: `tsc --noEmit` adds zero errors over the 10-error stale-test baseline;
  new unit suites `Backend/tests/pagination.test.ts` + `Backend/tests/logger-redact.test.ts` pass
  under a temp jest config bypassing the DB globalSetup (see the G11 worker report for exact runs).

## 15. Implementation note (2026-12-13) — G12 shared schemas / OpenAPI / generated types

- **`shared/schemas/`** (repo root): neutral zod schemas mirroring the **current** wire formats
  (capitalised bodies, `{msg}` responses) — `direction` (zod-free enum), `pagination` (G11 contract:
  `limit` 1..100 default 100, `offset` ≥0 default 0, `sort`, `order=asc|desc`), `auth`, `settings`,
  `busstops`, plus inferred types. Single source for the generator, the BE `settings.ts` import, the
  FE `Enums.ts` re-export, and `Backend/tests/shared-schemas.test.ts` (17/17 passing).
- **Zod resolution:** no workspaces/hoisting here, so a bare `zod` import inside `shared/` resolves in
  no consumer (verified 2026-12-13: no ancestor `node_modules` contains zod) — schema files import the
  Backend copy by relative path (`../../Backend/node_modules/zod`). `direction.ts` stays zod-free so
  RN/Metro never bundles the validator runtime for the two-value enum (`DirectionSchema` lives in
  `settings.ts`, re-exported from `index.ts`).
- **`Backend/openapi.yaml`** (committed, generated): OpenAPI 3.1, 32 operations under `/api`; request
  bodies via zod v4 native `z.toJSONSchema`; responses keep legacy keys + additive G11 envelope
  (`error{code,message}`, `requestId`) and list fields (`total`, `pagination`). Regenerate with
  `node Backend/scripts/generate-openapi.mjs` (deterministic — re-runs byte-identical), then
  `yarn generate:api` in `Frontend/` for `app/api/generated/types.ts` (openapi-typescript; additive —
  hand-written `app/api/api.ts` unchanged). `node Backend/scripts/check-api-drift.mjs` exits 1 on
  stale YAML or stale FE types (G13 CI entrypoint).
- **Direction unification:** `Frontend/app/classes/Enums.ts` re-exports the shared enum (name/values
  identical); `Backend/routes/api/settings.ts` imports it instead of its local copy (`DIRECTION_FIELD`
  untouched).
- **Metro:** `watchFolders = [repoRoot]` in `Frontend/metro.config.js` — required, verified:
  `npx expo export --platform android` fails "Unable to resolve module
  ../../../shared/schemas/direction" without it and succeeds with it.
- **Deps added** (junctioned main-checkout `node_modules`): BE devDep `js-yaml` 3.14.1 (promoted from
  transitive); FE `zod` 4.6.7 + devDep `openapi-typescript` 7.13.0. No `zod-to-json-schema` dep (zod v4
  native). Verified (G12 worker, pre-merge baselines): drift exit 0 (tamper → exit 1),
  generator ×2 byte-identical.

## 16. Implementation note (2026-12-13) — G17 platform (Backend only, uncommitted in s2g17 worktree)

- **Express 4 → 5** (`Backend/package.json`: `express ^5.1.0`, locked 5.3.0; `@types/express ^5.0.0`):
  no wildcard (`*name`) or optional-param (`:id?`) routes exist in this codebase (grep-verified; all
  routes are literals or required `:param`), so no path-to-regexp v8 route fixes were needed.
  Express 5's changed default query parser (`simple`) is pinned back to `extended` in `server.ts`
  for byte-identical Express 4 query behavior. No `req.query`/`req.params` assignments exist.
- **compression** (`^1.8.0` + `@types/compression`): mounted in `server.ts` right after
  `express.json()`, before all routers. G11 pagination is now merged in from Sprint 1, so the
  post-pagination ordering from `CLEANUP_TASK.md` G17 is noted as a deviation; compression is
  response-side and unaffected by list pagination.
- **LTA circuit breaker** (`Backend/util/circuitBreaker.ts`, hand-rolled — no new dependency):
  `CircuitBreaker` (closed/open/half-open, consecutive-failure threshold, reset timeout, single
  half-open probe, injectable clock) wraps the LTA calls in `util/ltaClient.ts` via the shared
  `ltaCircuitBreaker` (threshold 5, reset 30s). Missing-key misconfiguration is asserted before
  `exec()` so it never trips or is masked by the breaker; fail-fast errors map to the existing
  L2 shape (`502` + `upstream_unavailable`, generic message, stale-cache fallback preserved).
  DB/Prisma calls are not wrapped. Tests: `tests/circuitBreaker.test.ts` (6) + breaker case in
  `tests/ltaClient.test.ts`.
- **Out of scope (separate efforts, unchanged):** Node/Expo upgrades — pins already moved past
  Node 18 (`engines >=22 <23`, `.nvmrc` 22.24.0); Expo SDK version untouched (Frontend).
- **Deploy scripts (G16 follow-up, 2026-12-14):** `Backend/package.json` now has `build: tsc` and
  `start-online: node dist/server.js` (was `node server.js`, which never existed); root scripts and
  the `Procfile` were already repaired in G16. §7's older "broken root scripts / stale deploy"
  bullet predates these fixes.

## 17. Implementation note (2026-12-14) — per-stop tracked buses

Feature: each saved stop (Going Out/Home card → **⋮ → Track Buses**) lists every
service through that stop with a Switch; toggles are local to the modal —
**OK** persists only changed rows via `POST|DELETE
/api/me/settings/tracked-services` then refetches and closes (on save failure
the modal stays open with edits intact), **Cancel**/backdrop discards — and the
card's arrivals list then shows only that stop's tracked buses (different stops
track different sets).

- **Semantics (`BusStopSetting.trackingConfigured`, new `@default(false)`):**
  never toggled = track every bus through the stop (`busStopServices` ignored);
  after any toggle the flag is `true` and `busStopServices` is the exact tracked
  set (empty = none). Legacy rows with explicit services keep them (rows win).
  Existing DBs need `yarn generate && yarn db`; see `ISSUES.md` items 1–6
  (same stop in both directions, update-all wipe, concurrent-toggle race).
- **Backend (`routes/api/me.ts`):** track/untrack share `syncTrackedService` —
  validates settings/stop/**direction membership**/route/service (404s preserved,
  wrong-direction stops now 404 instead of silently moving lists), computes the
  effective set (materializing all stop services on first toggle), rewrites join
  rows + flag in one `$transaction`. Both directions are idempotent 200s
  (untrack of an untracked bus previously 404'd). Response shapes unchanged;
  OpenAPI drift check passes.
- **Backend (`routes/api/bus-stops.ts` GET `:code/tracked-services`):** flags are
  now scoped to the requested stop only (previously aggregated across all stops
  in the direction — tracking bus X at stop A flagged it at stop B), deduped by
  service, `trackingConfigured` honoured.
- **Frontend:** `TrackingOverlay` keeps a local copy snapshotted at open
  (parent refetch intervals must not clobber edits); switches flip locally,
  **OK** saves only changed rows sequentially (all disabled while saving,
  toast with server reason + stay-open on failure, parent refetch on success),
  **Cancel**/backdrop discards; `TrackingBusDetails` Switch gains
  `disabled`/`testID`
  (`tracking-switch-<serviceNo>`)/accessibility label. `BusStopSaved` passes the
  tracked set to `BusStop` (`trackedServiceNos`; `undefined` = unfiltered for
  Search/Location lists, `[]` = "No tracked buses arriving at this stop").
  `app/api/api.ts` needed no changes (G15 surface already correct).
- **Tests:** backend `me.test.ts` +8 (defaults-all-tracked, per-stop isolation,
  untrack-all, idempotent track/untrack, wrong-direction 404, unknown-service
  404, 401s; seed gained service 999 at both stops). FE: new
  `BusStop.tracking.test.js` (filtering) + `TrackingOverlay.test.js`
  (instant-save/optimistic/rollback); repaired pre-existing stale suites
  (GoingOut/Home Provider, ModalAdder fake timers, BusStopSaved/BusInformation
  native/API mocks, AsyncStorage mock, 7 stale snapshots) — see `ISSUES.md`.
  Backend Jest now `maxWorkers: 1` (shared single test DB; parallel workers
  corrupted fixtures), FE Jest `maxWorkers: 2` + `workerIdleMemoryLimit: 1GB`.
- **Verified (2026-12-14):** Backend `tsc --noEmit` exit 0, full Jest
  **15/15 suites, 156/156 tests**; Frontend `tsc --noEmit` exit 0, full Jest
  **11/11 suites, 39/39 tests, 10/10 snapshots** (`--forceExit` for leaked
  component timers); `check-api-drift.mjs` exit 0. No device/emulator run
  (long-path worktree; see ISSUES.md #7).

## 18. Implementation note (2026-12-14) — DB-truth settings rehydration

Startup hydration (§4.1 nuance) fixed: `_loadSettings` previously fetched only
when a direction list was `null` (slice initial state is `[]`, so it never
fired with persisted state), and `_getData` merged with append-only
`addBusStopBus`, so locally-persisted stops absent from the DB (e.g. after a
reseed or fresh login) lingered forever and then failed tracked-bus saves with
"Bus stop setting not found".

- **`rehydrateSettingsFromDb`** (`app/redux/features/busStops/rehydrateSettings.ts`):
  fetches `GET /me/settings` and dispatches the new `setBusStops` replace-reducer
  with normalized lists (dedupe by stop/service, tracked services preserved).
  `settings: null` clears both lists; network/5xx keeps persisted lists
  (offline fallback); 401 keeps previous logout behaviour in `App.tsx`.
- **`App.tsx`:** `_loadSettings` now always rehydrates after a valid-token
  check; login (`_handleURL`), `SettingsProvider.updateSettings`, and
  Search/Location `beforeRemove` all flow through the same replace path.
  Success is silent; empty/error/401 keep their toasts.
- Tests: `rehydrateSettings.test.ts` (8) covering replace/clear/error/401,
  normalization, and stale-stop removal through the real reducer. Verified:
  FE `tsc` exit 0, full Jest **12/12 suites, 50/50 tests**.
