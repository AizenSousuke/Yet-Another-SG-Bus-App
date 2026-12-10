# Swarm findings — TOOLING · TESTS · CONFIG · DEPLOY

Area: TOOLING, TESTS, CONFIG, DEPLOY
Worker: swarm subagent (read-only pass)
Date: 2026-12-09
Method: direct file reads (`read`/`grep`/`glob`) only. **No shell commands were
run** (shell unavailable by instruction), so nothing below was executed. Items
that are reasoned from file contents rather than observed are marked
*(reasoned, not run)*.

Inputs read first: `STRUCTURE.md`, `AGENTS.md`, then all manifests/configs/tests
listed below.

---

## 1. Package manifests & scripts inventory

### 1.1 Root `package.json`

- name `yasgba`, version `1.0.0`, **no `private` field**, `engines.node: "18.18"` (line 22).
- `"main": "\\backend\\server.js"` (line 6) — Windows-style backslash path pointing at
  a lowercase `backend` dir and a `server.js` that does not exist.
- Only dependency: `concurrently ^6.4.0` (devDependency, line 19).
- Root orchestrator scripts (lines 7-17):

| Script | Command (as written) | Notes |
|---|---|---|
| `start` | `concurrently "cd backend && npx cross-env NODE_ENV=development nodemon server.js" "cd frontend && yarn start"` | lowercase dirs; runs `server.js`, but Backend has only `server.ts` (no `server.js`, no `dist/`). `npx cross-env`/`nodemon` resolve from `Backend/node_modules` after the `cd`, so the missing file is the blocker. |
| `backend` | `concurrently "cd backend && yarn nodemon server.js"` | same `server.js` problem |
| `frontend` | `adb reverse tcp:8080 tcp:8080 && cd frontend && yarn start` | lowercase dir; `Frontend` `start` script repeats the same `adb reverse` (duplicate but harmless) |
| `frontend-production` | `adb reverse tcp:8080 tcp:8080 && cd frontend && yarn production` | not mentioned in `STRUCTURE.md` §6 |
| `emulator` | `cd frontend/config && Emulator.bat` | **dead**: `Frontend/config/` does not exist in this checkout |
| `testbackend` | `cd backend && yarn test` | inherits watch-mode `jest` |
| `testfrontend` | `cd frontend && yarn test` | inherits watch-mode `jest` |
| `test` | `concurrently "cd backend && yarn test" "cd frontend && yarn test"` | both sides run watch mode |
| `postinstall` | `concurrently "cd frontend && yarn install" "cd Backend && yarn install"` | **mixed case**: `frontend` (lowercase) + `Backend` (correct case) |

Path-case summary for root scripts: `start`, `backend`, `frontend`,
`frontend-production`, `emulator`, `testbackend`, `testfrontend`, `test`,
`postinstall` (one side), `main` all use lowercase `backend`/`frontend`; only
`postinstall`'s second half uses `Backend`. Works on Windows/macOS, fails on
case-sensitive Linux.

### 1.2 `Backend/package.json`

No `name`, `version`, `private` or `engines` fields.

Dependencies: `@prisma/client ^6.5.0`, `axios ^0.24.0`, `bcryptjs ^2.4.3`,
`config ^3.3.6`, `cookie-parser ^1.4.6`, `cors ^2.8.5`, `express ^4.17.1`,
`express-session ^1.17.2`, `express-validator ^6.13.0`, `gravatar ^1.8.2`,
`jsonwebtoken ^8.5.1`, `mongoose ^6.0.12`, `passport ^0.5.0`,
`passport-facebook ^3.0.0`.

DevDependencies: `@types/express ^4.17.21`, `@types/jest ^29.5.13`,
`@types/node ^22.1.0`, `cross-env ^7.0.3`, `jest ^29.2.1`,
`mongodb-memory-server ^10.0.0`, `nodemon ^3.1.4`, `prisma ^6.5.0`,
`supertest ^6.2.1`, `ts-jest ^29.0.5`, `ts-node ^10.7.0`, `typescript ^5.3.0`.

Scripts (lines 32-39):

| Script | Command | Notes |
|---|---|---|
| `test` | `jest --watch --all --detectOpenHandles` | **watch mode**, never exits; use `npx jest --watchAll=false` |
| `start` | `cross-env NODE_ENV=development yarn nodemon server.ts` | the only dev entry that actually runs TypeScript |
| `start-online` | `node server.js` | **stale**: no `server.js` anywhere in `Backend/` (only `server.ts`; `tsconfig` emits to `dist/`) |
| `generate` | `rm -rf tmp && mkdir tmp && cat prisma/*.prisma > tmp/schemaCombined.prisma && npx prisma generate --schema=tmp/schemaCombined.prisma && rm tmp/schemaCombined.prisma && rm -rf tmp` | **Unix-only** (`rm`, `cat`, `mkdir`) |
| `db` | same concat + `npx prisma db push --schema=tmp/schemaCombined.prisma` | **Unix-only** |
| `seed` | `npx prisma db seed` | uses `"prisma": { "seed": "ts-node prisma/seed.ts" }` (lines 40-42) |

There is **no `build`, `lint` or `start:prod` script**; `tsconfig.json` has
`outDir: "./dist"` but nothing ever compiles to it (`dist/` absent).

### 1.3 `Frontend/package.json`

name `yasgba`, version `1.0.0`, `private: true`, no `engines`. Also carries a
legacy CRA-style `"proxy": "https://localhost:5000"` (line 87) that nothing in
React Native/Expo reads, plus a `resolutions` block (lines 88-93).

Key dependencies: `expo ~50.0.17`, `react-native 0.73.6`, `react 18.2.0`,
`@reduxjs/toolkit ^2.2.6`, `react-redux ^9.1.2`, `axios ^0.21.1`,
`expo-dev-client ~3.3.11`, `expo-location ~16.5.5`, `react-native-maps 1.14.0`,
`@react-navigation/* ^5.x`, `redux-persist ^6.0.0`, `redux-logger ^3.0.6`.

Key devDependencies: `jest ^29.2.1`, `jest-expo ~50.0.4`, `detox ^20.17.0`,
`@config-plugins/detox ^7.0.0`, `@testing-library/react-native ^7.2.0`,
`@testing-library/jest-dom ^5.16.5`, `typescript ^5.3.0`, `concurrently ^6.4.0`,
`cross-env ^7.0.3`. Leftovers that look unused in an RN app: `supertest ^6.2.1`,
`ts-jest ^29.0.5`, `ts-node ^10.7.0`, `@types/express ^4.17.21` (grep finds no use
outside the manifest), `fbjs-scripts`, `expo-detox-hook`, `detox-expo-helpers`
(legacy Expo/Detox tooling).

Scripts (lines 2-20):

| Script | Command | Notes |
|---|---|---|
| `start` | `adb reverse tcp:8080 tcp:8080 && npx expo start --dev-client --android` | Android dev-client; duplicates the root `frontend` reverse |
| `startall` | `concurrently "emulator @Medium_Phone_API_34" "adb wait-for-device && adb reverse … && npx expo start --dev-client --android"` | AVD name differs from Detox `Pixel_4_API_30` |
| `build-development` | `adb reverse … && npx expo run:android` | dev build |
| `production` | `cross-env NODE_ENV=production && npx expo start --android` | **suspicious**: `cross-env` is given no child command; the `&&` means `expo` runs in a separate shell without `NODE_ENV` (and `cross-env` may exit non-zero). *(reasoned, not run)* |
| `ios` | `npx expo run:ios` | |
| `web` | `npx expo start --web` | web is legacy here (see webpack config) |
| `build-debug` | `npx react-native build-android` | |
| `build-release` | `set NODE_ENV=production && npx react-native build-android --mode=release` | **Windows-cmd only** (`set`); on cmd the value becomes `production ` with a trailing space |
| `build-eas` | `eas build -p android` | `eas` CLI is not a local dependency (global install assumed) |
| `build-old` | `expo build:android -t apk` | **dead**: Expo classic builds are retired |
| `eject` | `expo eject` | **dead**: `eject` removed in SDK 50 |
| `test` | `jest --watch --all --detectOpenHandles` | **watch mode** |
| `detoxtest` | `npx detox test -c android.emu.mac` | **dead**: no such configuration (only `android.emu.release.mac`) |
| `e2e` | `node_modules/.bin/jest **/*.e2e.js` | glob is not expanded on Windows cmd; doesn't use `e2e/jest.config.js` |
| `e2etest` | `eas build -p android -e test` | **dead**: `eas.json` has no `test` profile |
| `eas-build-pre-install` | `./eas-hooks/eas-build-pre-install.sh` | EAS build hook |
| `eas-build-on-success` | `./eas-hooks/eas-build-on-success.sh` | EAS build hook |

### 1.4 Yarn workspaces / locks

Three independent installs (no workspaces): root `yarn.lock`, `Backend/yarn.lock`,
`Frontend/yarn.lock` — confirmed by glob. Root `.npmrc` sets
`legacy-peer-deps=true` (needed for RN/Expo peer conflicts).

---

## 2. Test setup & inventory

### 2.1 Frontend unit tests

`Frontend/jest.config.js`: `preset: "jest-expo"`, `testEnvironment: "node"`,
`transformIgnorePatterns` (Expo/RN allow-list), `collectCoverage: false`,
`collectCoverageFrom` only `**/*.{js,jsx}` (so all TS/TSX source is excluded from
coverage), `setupFilesAfterEach` = `@testing-library/jest-dom/extend-expect` +
`./__mocks__/@react-native-async-storage/async-storage.js`.

Manual mocks:
- `Frontend/__mocks__/@react-native-async-storage/async-storage.js` — `getItem`
  returns `"{}"`, `setItem`/`removeItem`/`clear` no-op `jest.fn`s. It is a
  node-module manual mock (adjacent to `node_modules`), so Jest applies it
  automatically; also being listed in `setupFilesAfterEach` re-executes it
  (redundant but harmless).
- `Frontend/app/api/__mocks__/api.ts` — mocked API functions with sample bus-stop
  data; used via `jest.mock("../../api/api")` in `BusStopSaved.test.js`.

Test inventory (`Frontend/app/__Tests__/` + slice tests):

| File | Coverage |
|---|---|
| `__Tests__/Components/BusStop.test.js` | renders `BusStop` with a hand-written `react-native-maps` mock (forwardRef MapView with `getMapBoundaries`/`getCamera`); snapshot |
| `__Tests__/Components/BusDetails.test.js` | renders `BusDetails`, snapshot |
| `__Tests__/Components/BusInformation.test.js` | renders `BusInformation`, snapshot; route-tab interaction test is commented out |
| `__Tests__/Components/BusStopSaved.test.js` | mocks `api/api`; renders `BusStopSaved` default and with `GoingOut`/`code`; snapshots |
| `__Tests__/Components/ModalAdder.test.js` | renders `ModalAdder`, snapshot, press opens modal element (fake timers) |
| `__Tests__/Screens/GoingOut.test.js` | renders `GoingOut` with mocked `react-native-gesture-handler`; snapshot |
| `__Tests__/Screens/GoingHome.test.js` | renders `GoingHome`, same mocks; snapshot |
| `app/redux/features/busStops/busStopsSlice.test.ts` | slice + thunk (`getSettings`) with mocked api, store with BusStops + Home reducers |
| `app/redux/features/homePage/homePageSlice.test.ts` | initial state, `loggedIn`, `signIn` thunk with mocked `SignIn` |

Snapshots live in `__Tests__/{Components,Screens}/__snapshots__/` (5 component +
2 screen `.snap` files). There are no tests for `Search`, `LocationModal`,
`BusStopDetails`, the overlay components, or `settingsSlice`.

### 2.2 Frontend E2E / Detox

- `Frontend/e2e/jest.config.js`: `rootDir: '..'`, `testMatch: ['<rootDir>/e2e/**/*.e2e.js']`,
  `testTimeout: 120000`, `maxWorkers: 1`, Detox jest `globalSetup`/`globalTeardown`/
  `reporter`/`testEnvironment`.
- `Frontend/e2e/homeScreen.e2e.js`: launches the app, reloads RN, asserts
  `element(by.id("header")).toExist()` (the header `testID` exists in
  `Frontend/app/components/Home.tsx:55`).
- Detox config is embedded in `Frontend/package.json:96-204`:
  - test runner: `jest` with `config: "e2e/jest.config.js"`, `setupTimeout: 120000`.
  - devices: `simulator` (iPhone 14), `attached` (adb `.*`), `emulator` (`Pixel_4_API_30`).
  - apps: `ios.debug`, `ios.release`, `android.debug.mac`, `android.debug`,
    `android.release`, `android.release.mac`.
  - configurations: `ios.sim.debug`, `ios.sim.release`, `android.att.debug`,
    `android.att.release`, `android.emu.debug`, `android.emu.release`,
    `android.emu.release.mac`.
  - Stale bits: `ios.sim.debug` sets `binaryPath: "bin/Exponent.app"` (old Expo Go
    binary) at configuration level; `android.*` app builds use Windows
    `.\gradlew`; `detoxtest` references a non-existent `android.emu.mac`.

### 2.3 Backend tests

`Backend/jest.config.js`: `preset: "ts-jest"`, `testEnvironment: "node"`,
`globalSetup: "./tests/prisma-environment-setup.ts"`,
`globalTeardown: "./tests/prisma-environment-teardown.ts"`.

- `Backend/tests/prisma-environment-setup.ts` (102 lines): starts
  `MongoMemoryReplSet` (2-node replica set), rewrites `DATABASE_URL` to a
  `yasgbadevelopment` DB on the in-memory server, instantiates `PrismaClient`,
  then shells out to `rm -rf tmp && mkdir tmp`, `cat prisma/*.prisma > …`,
  `npx prisma db push`, fire-and-forget `npx prisma generate`, drops the DB and
  seeds one user (`test@example.com` / bcrypt hash of `hashedpassword123`).
  Exports `async () => ({ prisma, mongod })`.
  - Uses **Unix shell commands** → on Windows the try/catch logs a failure and
    continues; also needs network on first run to download a mongod binary.
  - `exec('npx prisma generate …')` is **not awaited** (line 72).
  - `runCommand('npx prisma db push …')` runs *after* `DATABASE_URL` is set, but
    `npx` may not be on PATH in the Jest child environment.
- `Backend/tests/prisma-environment-teardown.ts` (10 lines): `module.exports =
  async ({ prisma, mongod }) => { dropDatabase; disconnect; stop }`.
  **Likely broken**: Jest does not forward `globalSetup`'s return value to
  `globalTeardown` (it passes the global config object), so `prisma`/`mongod`
  destructure to `undefined` and the teardown throws. *(reasoned from Jest
  semantics, not run.)*

Test inventory:

| File | Coverage | State |
|---|---|---|
| `routes/api/auth.test.ts` | Auth API: `POST /signin` 400 invalid password, 200 + token, `GET /` authenticated user, `GET /checkTokenExpiry` expired status; own `MongoMemoryServer` + mongoose | **broken**: uses `UserModel` (lines 31/41/90) but never imports/defines it → `ReferenceError` at runtime |
| `routes/api/admin.test.ts` | `GET /api/admin` 200, non-admin cannot set admin, admin can; mocks `middleware/auth` and `models/User.ts`; uses `util/TestUtility` | live |
| `routes/api/busstops.test.ts` | Bus stops: get by code, 422 no code, 404 unknown, nearest by lat/long, empty nearest outside SG, search term, 422 no term, empty search, `/:code`, wrong code, 422 no code; own `MongoMemoryServer` | live (12 tests) |
| `routes/api/settings.test.ts` | Lines 1-232 are the **entire legacy Mongoose settings suite commented out**; live tail (lines 234-271) mocks `PrismaSingleton` with the setup's `prisma`, requires `server.ts` via supertest, signs in then `GET /api/settings` expecting 404 `There are no settings for this user.` | partially live (1 test) |
| `models/Settings.test.ts` | **Entirely commented out** → contains zero tests | **Jest fails files with no tests** ("Your test suite must contain at least one test.") *(reasoned, not run)* |
| `middleware/auth.test.ts` | Auth middleware: 401 no token, 401 expired, 200 valid token; mocks `models/User`; uses `util/TestUtility` | live |

Shared helper `Backend/util/TestUtility.ts`: `setupMongoTestDB`, `teardownMongoTestDB`
(note: doesn't disconnect mongoose), `RouteConfig` type,
`createTestAppWithRoutes` (mounts `Auth` middleware globally).

Coverage gaps: no tests for `users`, `bus`, `busroutes`, `busservices`, `busstop`
Mongoose models other than Settings, or `isLoggedIn`.

---

## 3. Build / config / deploy files

| File | Purpose | Status / notes |
|---|---|---|
| `Frontend/app.json` | Static Expo config: name "Yet Another SG Bus App", slug `yasgba`, scheme `yasgba`, iOS bundle id + Android package `com.onemanstudio.yasgba`, splash/icon, `@config-plugins/detox` plugin, `extra.eas.projectId` | Has **no** `TOKEN`/`BACKEND_API`/`MAPBOX`/`MAX_DISTANCE_IN_METRES`; those exist only in the gitignored `app.config.js` |
| `Frontend/eas.json` | EAS CLI `>= 7.8.1`; build profiles `development`, `preview`, `production`; `submit.production` | No `test`/`test_debug` profiles, yet `e2etest` script and `eas-hooks/*` reference them |
| `Frontend/babel.config.js` | `babel-preset-expo` + `@babel/plugin-proposal-unicode-property-regex` | live |
| `Frontend/metro.config.js` | default `expo/metro-config` | live; RN metro block commented out |
| `Frontend/webpack.config.js` | Expo web config wrapper | **legacy**: requires `@expo/webpack-config`, which is not in `package.json` (would only work if transitively installed) |
| `Frontend/tsconfig.json` | extends `expo/tsconfig.base`, `strict: true`, `noEmit`, `allowJs`, `jsx: react-native`; excludes babel/metro/jest configs | live |
| `Frontend/index.js` | Entry: `<Provider store>` + `<PersistGate>` around `App`, `registerRootComponent` | live (package.json has no `main`; Expo resolves `index.js`) |
| `Frontend/Dockerfile` | `reactnativecommunity/react-native-android` base, installs API-30 **arm64-v8a** system image, creates `Pixel_4_API_30` AVD | Experimental containerized emulator; x86_64 hosts would be very slow / wrong ABI; referenced by no script |
| `Frontend/docker-compose.yml` | `hmerritt/android-sdk:latest`, host networking, mounts repo to `/project/app` | Experimental; not referenced by any script |
| `Frontend/jest.config.js` | see §2.1 | live |
| `Frontend/__mocks__/...` | see §2.1 | live |
| `Backend/tsconfig.json` | target `es5`, commonjs, `outDir ./dist`, strict **off**, `esModuleInterop`, `skipLibCheck`, `forceConsistentCasingInFileNames`; no include/exclude | live; nothing builds to `dist/` |
| `Backend/docker-compose-mongo.yml` | local Mongo (`mongodb/mongodb-community-server:latest`), port 27017, `--replSet replicaSet`, mounts `init-mongo.sh` into the entrypoint init dir | live dev DB |
| `Backend/init-mongo.sh` | `mongosh` → `rs.initiate({_id:"replicaSet", members:[{host:"mongodb:27017"}]})`, tolerates already-initiated | host name matches the compose service/container `mongodb` |
| `.npmrc` (root) | `legacy-peer-deps=true` | live |
| `workspace.code-workspace` | VS Code workspace with a single folder `.` | trivial |
| `Procfile` (root) | `web: node ./Backend/server.js` (Heroku) | **stale**: no `server.js`, no build step, `tsconfig` would emit `dist/server.js`; README says deploy moved to Render |
| `.gitignore` (root) | `*\config`, `.env*`, `Frontend/app.config.js`, `/node_modules`, coverage, `.history`, … | `*\config` uses a Windows-style backslash; git treats `\` as an escape, so the pattern effectively matches names ending in `config` (works for `Backend/config`, but not the literal intent) *(reasoned, not tested)*. Also separate `.gitignore`s exist in `Backend/`, `Frontend/`, `Frontend/android/` |
| `.gitattributes` (root) | Git LFS filter for `*.app` binaries | live |

Declared-but-absent local files in this checkout: `Backend/config/` (must be
created; gitignored) and `Frontend/app.config.js` (must be created; gitignored).
Without them the backend `config` package fails at import and the frontend gets
`undefined` `BACKEND_API`/`TOKEN`.

---

## 4. Environment & config variable inventory

### 4.1 Backend `process.env.*` (grep of all TS/JS)

| Variable | Read at | Config fallback |
|---|---|---|
| `PORT` | `server.ts:4` | default `8080` |
| `NODE_ENV` | `server.ts:33`, `db.ts:10`, `classes/PrismaSingleton.ts:45` | used to skip `listen` in tests, logging, Prisma global caching |
| `jwtSecret` (lowercase!) | `server.ts:52`, `routes/api/auth.ts:202`, `routes/api/users.ts:97` | `config.get("jwtSecret")` |
| `FACEBOOK_APP_ID` | `server.ts:69` | `config.FACEBOOK_APP_ID` |
| `FACEBOOK_APP_SECRET` | `server.ts:71` | `config.FACEBOOK_APP_SECRET` |
| `FACEBOOK_CALLBACK_URL` | `server.ts:73` | `config.FACEBOOK_CALLBACK_URL` |
| `TOKEN_EXPIRY_DAYS` | `server.ts:95`, `server.ts:124` | `config.get("TOKEN_EXPIRY_DAYS")` |
| `FRONTEND_LINK` | `routes/api/auth.ts:85` | `config.FRONTEND_LINK` |
| `LTADataMallAPI` (lowercase `m`) | `routes/api/{admin:17,busservices:16,busroutes:15,bus:9,busstops:12}.ts` | `config.get("LTADataMallAPI")` |
| `mongoURI` (lowercase!) | `db.ts:4` | `config.get("mongoURI")` |
| `DATABASE_URL` | not read in code; consumed by Prisma from `prisma/schema.prisma` `env("DATABASE_URL")`; set in `tests/prisma-environment-setup.ts:51` | — |

Casing is inconsistent: `jwtSecret`, `mongoURI`, `LTADataMallAPI` are camelCase
env vars while the rest are UPPER_SNAKE.

### 4.2 Backend `config` keys (from `Backend/config/*.json`, via `config.get`)
`mongoURI`, `jwtSecret`, `LTADataMallAPI`, `FACEBOOK_APP_ID`,
`FACEBOOK_APP_SECRET`, `FACEBOOK_CALLBACK_URL`, `FRONTEND_LINK`,
`TOKEN_EXPIRY_DAYS`, `MAX_DISTANCE_IN_METRES` (`busstops.ts:111`).

### 4.3 Frontend

`process.env.*` reads:

| Variable | Read at |
|---|---|
| `BACKEND_API` | `app/api/api.ts:7` |
| `TOKEN` | `app/api/api.ts:36`, `App.tsx:83,136,223,240` |
| `MAX_DISTANCE_IN_METRES` | `app/api/api.ts:86` |
| `NODE_ENV` | `app/components/Home.tsx:45,50`; `Frontend/package.json` `production`/`build-release`; README `app.config.js` snippet |

`Constants.expoConfig?.extra` keys actually read by code: `BACKEND_API`
(`api.ts:7`), `TOKEN` (`App.tsx:83,136,223`), `MAX_DISTANCE_IN_METRES`
(`api.ts:86`). `Constants.linkingUri` is used for deep-link logging (`App.tsx:41`).

**`MAPBOX` is never read anywhere in the code** (grep: only README/AGENTS/STRUCTURE
mention it) — it is a dead config key. Also note the fallback precedence
`process.env.X ?? Constants.expoConfig?.extra?.X` and that `App.tsx:240` uses a
bare `"TOKEN"` fallback rather than the Expo extra value.

---

## 5. README.md vs reality

1. **Config filename**: README §"Frontend\app.config.json" (line 58) says
   `app.config.json`; the actual convention (and what `.gitignore:28` ignores) is
   `Frontend/app.config.js`.
2. **app.config snippet completeness**: the snippet returns only
   `{ android: { package }, extra }`. `app.json` already defines the Android
   package, and the snippet ignores the `config` argument, so fields like `name`,
   `slug`, `scheme`, `plugins`, `icons` from `app.json` may be lost depending on
   Expo's merge behavior *(unverified without running Expo)*. Safest form is
   `({ config }) => ({ ...config, ...overrides })`.
3. **`yarn backend`**: README (line 137-140) says run backend with `yarn backend`,
   but the root script runs `nodemon server.js` while only `server.ts` exists.
   Correct dev command is `cd Backend && yarn start`.
4. **Replica set**: README's `docker run … --replSet replicaSet` starts mongod
   with the option but never runs `rs.initiate`; Prisma transactions need an
   initiated replica set. `Backend/docker-compose-mongo.yml` + `init-mongo.sh`
   does it automatically.
5. **Emulator helper**: README documents `Frontend\config\Emulator.bat`; that
   folder doesn't exist here (and the root `emulator` script points at it).
6. **`expo start --dev-client`** (README line 159) vs the actual script
   `expo start --dev-client --android`.
7. **Deploy section** says "To be updated once the architecture has been set
   up", while a Heroku `Procfile` exists and the README TODO says hosting moved
   to Render.
8. README never mentions the Node 18.18 engine, `.npmrc` `legacy-peer-deps`, or
   that `yarn generate/db/seed` are Unix-only.
9. README's manual build (`npx react-native build-android`) matches `build-debug`;
   testing section matches the Detox `android.emu.release` configuration.

---

## 6. Corrections / additions to STRUCTURE.md §6-8

§6 Root tooling, CI, scripts:
- Add the two omitted root scripts: `frontend-production` and `emulator`
  (`emulator` is dead: `Frontend/config/` missing).
- Add root `"main": "\\backend\\server.js"` (Windows path, lowercase dir).
- Correct the implied claim that `yarn backend`/`yarn start` run the TS server:
  both run `nodemon server.js`, which does not exist. Only `cd Backend && yarn start`
  runs `server.ts`.
- `postinstall` is not uniformly correct-case: it is `cd frontend` (lowercase)
  **and** `cd Backend` (correct) in the same script.
- CI detail: `.github/workflows/main.yml` is the only workflow; it runs
  `cd frontend && yarn install && npx detox build/test -c android.emu.release`
  on `self-hosted`, push-only on `dev-nik/feature/deploy-to-android`, Node 18.15
  (vs engines 18.18). No emulator provisioning step; `cd frontend` breaks on
  case-sensitive runners, while the Detox `android.release` build uses Windows
  `.\gradlew` (breaks on Linux runners) — the workflow is internally inconsistent
  about the runner OS.
- `.gitignore`: also `Backend/.gitignore`, `Frontend/.gitignore`,
  `Frontend/android/.gitignore` exist; root `*\config` uses a backslash (git
  escape) rather than a path separator.
- `Procfile` is stale for a second reason: `Backend/tsconfig.json` emits to
  `dist/`, so even a compiled build would be `dist/server.js`, not
  `Backend/server.js`. `Backend/package.json` `start-online` is stale for the
  same reason.

§7 Known quirks:
- Confirm both watch-mode test scripts (`Backend` and `Frontend`).
- Add: EAS hooks/config are stale (`eas-build-on-success.sh` calls
  `detox test --configuration android.release|android.debug|ios.release|ios.debug`,
  none of which exist, and checks `EAS_BUILD_PROFILE` `test*` profiles that
  `eas.json` doesn't define).
- Add: `Frontend/package.json` `production` script misuses `cross-env` (no child
  command) and `build-release` uses Windows-only `set`.
- Add: `webpack.config.js` depends on `@expo/webpack-config` which isn't declared.

§8 Runbook:
- Replace `yarn backend` with `cd Backend && yarn start` (root script targets a
  missing `server.js`).
- For the DB, prefer `docker compose -f Backend/docker-compose-mongo.yml up`
  (replica set is initiated) over the bare `docker run … --replSet` line, or add
  `rs.initiate()` manually.
- `yarn frontend` runs `adb reverse` twice (root script + Frontend `start`).

---

## 7. Corrections / additions to AGENTS.md

- "Root scripts wrap both packages (`yarn start|backend|frontend|test`)" is
  true, but `yarn start`/`yarn backend` currently target a non-existent
  `server.js`; the working backend dev entry is `cd Backend && yarn start`.
- "`yarn backend` → API :8080 (nodemon, TS)" is inaccurate: the root script runs
  `nodemon server.js` (not TS). The TS entry is `Backend`'s own `start`.
- Node version: root `engines` is 18.18, but CI pins 18.15.
- Test guidance should note that the Backend one-shot run is not reliably green
  out of the box: global setup shells out to Unix `rm/cat`, `models/Settings.test.ts`
  has zero live tests, and `routes/api/auth.test.ts` references an undefined
  `UserModel` (all reasoned from source; not executed here).
- The Frontend `test` script is watch mode too; `npx jest --watchAll=false` is
  the correct one-shot form for both packages.
- AGENTS' claim that config comes from `Frontend/app.config.js` is correct, but
  note the README calls it `app.config.json` and the file is absent in this
  checkout.
- `MAPBOX` should not be listed as a meaningful Expo `extra` key: no code reads it.

---

## 8. Unverified items (no shell available)

- Whether `npx jest --watchAll=false` passes/fails in either package (all test
  state above is from source reading; `models/Settings.test.ts` failing for
  "no tests" and `auth.test.ts` failing on `UserModel` are reasoned, not observed).
- `cross-env` behavior when invoked with no child command in the `production`
  script.
- Expo's exact merge semantics for `app.config.js` over `app.json`.
- Git's exact interpretation of the `*\config` ignore pattern.
- Whether `@expo/webpack-config` is available transitively (webpack path).
- Detox/EAS runs (need emulator, APK, EAS account).

---

## 9. File inventory of this report's sources

Manifests: `package.json`, `Backend/package.json`, `Frontend/package.json`
Tests/configs: `Frontend/jest.config.js`, `Frontend/e2e/jest.config.js`,
`Frontend/e2e/homeScreen.e2e.js`, `Frontend/__mocks__/@react-native-async-storage/async-storage.js`,
`Frontend/app/api/__mocks__/api.ts`, `Backend/jest.config.js`,
`Backend/tests/prisma-environment-{setup,teardown}.ts`, all six `*.test.ts` files,
`Backend/util/TestUtility.ts`
Build/deploy: `Frontend/{app.json,eas.json,babel.config.js,metro.config.js,webpack.config.js,tsconfig.json,Dockerfile,docker-compose.yml,index.js,eas-hooks/*.sh}`,
`Backend/{tsconfig.json,docker-compose-mongo.yml,init-mongo.sh}`,
root `{.npmrc,workspace.code-workspace,Procfile,.gitignore,.gitattributes}`,
`Frontend/.gitignore`, `Backend/.gitignore`, `.github/workflows/main.yml`,
`README.md`, `STRUCTURE.md`, `AGENTS.md`.
