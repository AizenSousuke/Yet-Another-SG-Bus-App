# Swarm findings — BACKEND DATA LAYER & CONFIG

Date: 2026-12-09 · Worker area: backend data layer · Method: direct file reads only
(no shell commands were run; anything that needs execution is marked **unverified**).

Scope covered: `Backend/db.ts`, `Backend/classes/PrismaSingleton.ts`, `Backend/models/**`,
`Backend/interfaces/IUser.ts`, `Backend/prisma/**`, `Backend/docker-compose-mongo.yml`,
`Backend/init-mongo.sh`, `Backend/tests/**`, `Backend/jest.config.js`, `Backend/tsconfig.json`,
plus a repo-wide grep for config reads.

---

## 0. Headline findings (read these first)

1. **There are no active Mongoose models.** Every Mongoose schema/model file is 100 %
   commented out (`models/User.ts`, `models/Settings.ts`, `models/DataMall/*.ts`). The only
   active file in `models/` is `BusStopBuses.ts`, which is a plain TypeScript interface +
   class, not a Mongoose model. `db.ts` still opens a Mongoose connection, but nothing in the
   backend registers a Mongoose model anymore.
2. **All real persistence in routes is Prisma.** Every route that touches the DB uses
   `prisma.*` (`user`, `setting`, `settingSchema`, `busStopSetting`, `busStopService`,
   `busStop`, `busService`, `busRoute`, `busStop`).
3. **Prisma has 8 models across 7 model files + `schema.prisma`** (verified below).
4. **`seed.ts` is a full refresh, not an upsert**: `deleteMany` for the three LTA collections,
   then `createMany`, all inside one interactive transaction with a 10-minute timeout.
5. **Config keys used by the backend are exactly the README `default.json` set plus
   `DATABASE_URL` (Prisma) and env-only `PORT`/`NODE_ENV`.** `MAX_DISTANCE_IN_METRES` is read as a
   direct property (`config.MAX_DISTANCE_IN_METRES`), not `config.get(...)`.

---

## 1. Prisma data layer

### 1.1 Files

| File | Models |
|---|---|
| `Backend/prisma/schema.prisma` | generator + datasource only |
| `Backend/prisma/user.prisma` | `User` |
| `Backend/prisma/setting.prisma` | `Setting`, `SettingSchema` |
| `Backend/prisma/busstop.prisma` | `BusStop` |
| `Backend/prisma/busservice.prisma` | `BusService` |
| `Backend/prisma/busroute.prisma` | `BusRoute` |
| `Backend/prisma/busstopservice.prisma` | `BusStopService` |
| `Backend/prisma/busstopsetting.prisma` | `BusStopSetting` |
| `Backend/prisma/seed.ts` | seed script (see §3) |

`schema.prisma` (lines 7–15):

```prisma
generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["prismaSchemaFolder"]
}
datasource db {
  provider = "mongodb"
  url      = env("DATABASE_URL")
}
```

Note: `prismaSchemaFolder` is enabled, yet the `package.json` scripts still concatenate all
`.prisma` files into one `tmp/schemaCombined.prisma` before `prisma generate` / `db push`
(`Backend/package.json:36-37`) — the folder preview is effectively unused by the scripts.

### 1.2 Prisma models (all fields verified by file read)

All IDs are `String @id @default(auto()) @map("_id") @db.ObjectId` (Mongo ObjectId).

| Model | Fields | Relations / constraints |
|---|---|---|
| **User** (`user.prisma`) | `name String`; `socialId String? @unique`; `email String @unique`; `password String`; `avatar String?`; `isAdmin Boolean @default(false)`; `token String? @unique`; `refreshToken String?`; `tokenExpiryDate DateTime?`; `createdAt DateTime @default(now())`; `updatedAt DateTime @updatedAt`; `settingId String? @db.ObjectId`; `Setting Setting?` | `Setting?` is the back-relation of `Setting.user`. `settingId` is a **plain scalar, not wired to the relation** (redundant with `Setting.userId`). |
| **Setting** (`setting.prisma`) | `userId String @unique @db.ObjectId`; `user User @relation(fields:[userId], references:[id])`; `darkMode Boolean @default(false)`; `createdAt`; `updatedAt`; `settingsSchema SettingSchema?` | 1:1 User↔Setting (unique `userId`). |
| **SettingSchema** (`setting.prisma`) | `userId String @unique @db.ObjectId`; `goingOut BusStopSetting[] @relation("SettingsGoingOut")`; `goingHome BusStopSetting[] @relation("SettingsGoingHome")`; `settingsId String @unique @db.ObjectId`; `settings Setting @relation(fields:[settingsId], references:[id])` | `userId` is a **denormalized scalar with no relation to `User`**. 1:1 Setting↔SettingSchema. |
| **BusStop** (`busstop.prisma`) | `busStopCode String @unique`; `roadName String`; `description String`; `location Json`; `createdAt`; `updatedAt`; `busStopSetting BusStopSetting[]`; `busRoutes BusRoute[]` | `location` is `Json` (not a native geo type); the `2dsphere` index is created manually (see §3). |
| **BusService** (`busservice.prisma`) | `serviceNo String`; `operator String`; `direction Int`; `category String`; `originCode String`; `destinationCode String`; `am_peak_freq String`; `am_offpeak_freq String`; `pm_peak_freq String`; `pm_offpeak_freq String`; `loopDesc String`; `BusStopService BusStopService[]` | **No unique constraint / index** on `(serviceNo, direction)` despite route code looking services up by both. |
| **BusRoute** (`busroute.prisma`) | `serviceNo String`; `operator String`; `direction Int`; `stopSequence Float`; `busStopCode String`; `distance Float`; `wd_firstBus`, `wd_lastBus`, `sat_firstBus`, `sat_lastBus`, `sun_firstBus`, `sun_lastBus` (`String`); `busStop BusStop @relation(fields:[busStopCode], references:[busStopCode], onDelete: Cascade)` | Relation is on the **business key** `busStopCode`, not `id`. No `@@index`/`@@unique` on `(serviceNo, busStopCode)` even though `/busroutes/:serviceNo/:busStopCode` filters on both. |
| **BusStopService** (`busstopservice.prisma`) | `busStopSettingId String @db.ObjectId` + relation (cascade); `busServiceId String @db.ObjectId` + relation (cascade) | Join table between `BusStopSetting` and `BusService` (not directly `BusStop`). `@@unique([busStopSettingId, busServiceId])`. |
| **BusStopSetting** (`busstopsetting.prisma`) | `userId String @db.ObjectId`; `busStop BusStop @relation(fields:[busStopId], references:[id], onDelete: Cascade)`; `busStopId String @db.ObjectId`; `busStopServices BusStopService[]`; `settingSchemaGoingOut SettingSchema? @relation("SettingsGoingOut", fields:[settingSchemaGoingOutId], references:[id])`; `settingSchemaGoingHome SettingSchema? @relation("SettingsGoingHome", ...)`; `settingSchemaGoingOutId String? @db.ObjectId`; `settingSchemaGoingHomeId String? @db.ObjectId` | `@@unique([busStopId, userId])`. `userId` has **no relation to `User`** (denormalized). |

Count: **8 Prisma models** (`User`, `Setting`, `SettingSchema`, `BusStop`, `BusService`,
`BusRoute`, `BusStopService`, `BusStopSetting`).

Design observations (from schema reading, not runtime):
- Three different models store a bare `userId` (`SettingSchema`, `BusStopSetting`) or
  `settingId` (`User`) without referential linking; only `Setting.userId` is a real relation.
- `onDelete: Cascade` on `BusRoute.busStop` and `BusStopSetting.busStop` means deleting a
  `BusStop` can cascade into user settings (see seed note §3.3).

### 1.3 `classes/PrismaSingleton.ts`

- Lines 1–31: the **old class-based singleton is fully commented out**.
- Active code (lines 33–49): imports `PrismaClient`, then exports a module-level singleton:

```ts
const globalForPrisma = global as unknown as { prisma?: PrismaClient };
export const prisma = globalForPrisma.prisma ?? new PrismaClient({ log: ["error", "warn"] });
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
export default prisma;
```

- So there is **no `PrismaSingleton` class anymore**; consumers do `import prisma from
  "../../classes/PrismaSingleton"` (or named `{ prisma }`). Caching on `globalThis` avoids
  hot-reload connection leaks in dev. `log: ["error","warn"]` (no `info`).
- Connection URL comes from `DATABASE_URL` via the generated client / `schema.prisma` datasource.
  It is **not** read in this file.

### 1.4 Which backend modules use which Prisma models
(grep of `prisma.<model>.` across `Backend/**/*.ts`)

| Consumer | Prisma models used |
|---|---|
| `server.ts` (Passport FB strategy, serialize/deserialize) | `user` |
| `middleware/auth.ts:27` | `user` (lookup by `token`, checks `tokenExpiryDate`) |
| `routes/api/auth.ts` | `user` |
| `routes/api/users.ts` | `user` |
| `routes/api/admin.ts:112` | `user` (`isAdmin` update by email) |
| `routes/api/busstops.ts` | `busStop` (`findFirst`, `findRaw`, `aggregateRaw` `$geoNear`, `create`) |
| `routes/api/busroutes.ts` | `busRoute` |
| `routes/api/busservices.ts` | `busService` |
| `routes/api/settings.ts` | `setting`, `settingSchema`, `busStop`, `busStopSetting`, `busStopService`, `busService`, `busRoute` |
| `tests/prisma-environment-setup.ts` | `user` |
| `prisma/seed.ts` | `busStop`, `busService`, `busRoute` (+ `$transaction`, `$runCommandRaw`) |

---

## 2. Mongoose data layer

### 2.1 Model files — all dead code except one type module

| File | Status | Contents |
|---|---|---|
| `Backend/models/User.ts` | **Entirely commented out** (lines 1–63) | Would-be schema: `UserId ObjectId`, `SocialId`, `Name`, `Email unique`, `Password`, `Avatar`, `IsAdmin`, `Token`, `RefreshToken`, `TokenExpiryDate`, `DateModified`; `mongoose.model("user", ...)`. **No export.** |
| `Backend/models/Settings.ts` | **Entirely commented out** (lines 1–55) | Would-be `BusStopSettingsSchema` (`BusStopCode Number`, `BusesTracked [Number]`), `SettingsSettingsSchema` (`GoingHome`/`GoingOut` arrays), `SettingsSchema` (`UserId ObjectId ref "user"`, `Settings`, `DateCreated`, `DateUpdated`). **No export.** |
| `Backend/models/BusStopBuses.ts` | **Active** (lines 1–11) | `export interface IBusStopBuses { busStopCode: string; busService: string; tracked: boolean }` and `export class BusStopBuses implements IBusStopBuses` (`tracked = false`). Plain TS, **not Mongoose**. Only used as a type by `routes/api/settings.ts:6,416`. |
| `Backend/models/DataMall/BusStop.ts` | **Entirely commented out** (lines 1–29) | Would-be `BusStopCode`, `RoadName`, `Description`, `Location` (`Point`, coordinates), `BusStopSchema.index({ Location: "2dsphere" })`. **No export.** |
| `Backend/models/DataMall/BusRoutes.ts` | **Entirely commented out** (lines 1–59) | Would-be LTA route fields (`ServiceNo`, `Operator`, `Direction`, `StopSequence`, `BusStopCode`, `Distance`, `WD/SAT/SUN_FirstBus/LastBus`). **No export.** |
| `Backend/models/DataMall/BusServices.ts` | **Entirely commented out** (lines 1–54) | Would-be LTA service fields (`ServiceNo`, `Operator`, `Direction`, `Category`, `OriginCode`, `DestinationCode`, AM/PM peak/offpeak freqs, `LoopDesc`). **No export.** |
| `Backend/models/Settings.test.ts` | **Entirely commented out** (lines 1–160) | No active test. |
| `Backend/interfaces/IUser.ts` | Active but **unused** (grep for `IUser` in `Backend` → no matches) | Hand-written `interface User` mirroring the Prisma `User` fields (camelCase) + `settingId`, `Setting: any`. Comment says "Sample interface for prisma user model". |

**Net: 0 registered Mongoose models, 0 active Mongoose schemas.** The Mongoose connection in
`db.ts` currently has nothing to register.

### 2.2 Which routes import/require them

| Route | Line | Expression | Actual effect |
|---|---|---|---|
| `routes/api/admin.ts` | 6–7 | `require("../../models/DataMall/BusStop").default`, `require("../../models/User").default` | Both resolve to `undefined` (files export nothing). Only referenced inside commented-out code (lines 27–84). |
| `routes/api/busroutes.ts` | 8 | `require("../../models/DataMall/BusRoutes").default` | `undefined`; route uses Prisma instead. |
| `routes/api/busservices.ts` | 7 | `require("../../models/DataMall/BusServices").default` | `undefined`; route uses Prisma instead. |
| `routes/api/settings.ts` | 6 | `import { IBusStopBuses } from "../../models/BusStopBuses"` | Type-only import; works. |
| `routes/api/busstops.test.ts` | 6 | `import BusStop from "../../models/DataMall/BusStop"` then `BusStop.insertMany(...)` | `undefined.insertMany` → would throw at runtime (code-reading; **unverified**). |
| `routes/api/admin.test.ts` | 7, 24 | `import User ...`, `jest.mock("../../models/User.ts")` | Mock of a module with no exports. |
| `middleware/auth.test.ts` | 12 | `jest.mock('../models/User')` then uses global `User.findOne` (lines 33, 53, 63) | `User` is never imported → would be a `ReferenceError` (code-reading; **unverified**). |
| `routes/api/auth.test.ts` | 26–101 | uses `UserModel(...)` | `UserModel` is never imported/defined in the file → would throw (code-reading; **unverified**). |

### 2.3 `Backend/db.ts` (17 lines)

- `require("mongoose")`, `require("config")` (CommonJS in a `.ts` file).
- `const db = process.env.mongoURI ?? configuration.get("mongoURI")` (line 4) — env wins over
  `config/default.json`.
- `connectDB()` awaits `mongoose.connect(db)`, logs on success, and on failure logs
  `err.message` then `process.exit(1)` (lines 11–15).
- ⚠️ It **logs the raw connection string** (`console.log("mongoURI process.env.mongoURI: ...")`
  and `console.log("db: ...")`, lines 3/5) — if the URI embeds credentials (Atlas example in
  README does), they end up in logs.
- Called once from `server.ts:31` before `listen` (which is skipped when `NODE_ENV === "test"`).

---

## 3. Seed flow (`Backend/prisma/seed.ts`)

### 3.1 Sources
- Imports `getPromisesForAllBusStopsFromLTADataMallAPI` and
  `getPromisesForAllBusServicesFromLTADataMallAPI` from `../routes/api/admin`
  (`admin.ts:175-237`), and `getPromisesForAllBusRoutesFromLTADataMallAPI` from
  `../routes/api/busroutes` (`busroutes.ts:162-192`).
- LTA endpoints used (via `http://datamall2.mytransport.sg/ltaodataservice/...`):
  `BusStops`, `BusServices` (admin.ts), `BusRoutes` (busroutes.ts).
- Auth header: `{ Accept: "application/json", AccountKey: process.env.LTADataMallAPI ?? config.get("LTADataMallAPI") }`.
- Pagination: `$skip` in steps of 500, **2 parallel requests per loop**, 100 ms delay between
  loops (`Util.delay(100)`), loop ends when a batch's combined `data.value` is empty. Per-request
  errors are caught and replaced with `{ data: { value: [] } }` (a batch with one failed and one
  successful request still proceeds; a fully failed batch silently ends pagination).

### 3.2 Write strategy (lines 11–101)
1. IIFE with **no try/catch and no `$disconnect()`/`process.exit`** at the end.
2. `await prisma.$transaction(async transaction => { ... }, { timeout: 1000 * 60 * 10 })` — one
   interactive transaction, 10-minute timeout.
3. Fetch all three datasets (bus stops, services, routes) via the helpers above.
4. `transaction.busStop.deleteMany({})`, then `busService.deleteMany`, then `busRoute.deleteMany`.
5. Create a `2dsphere` index on `busStop.location` with
   `prisma.$runCommandRaw({ createIndexes: "busStop", indexes: [{ key: { location: "2dsphere" }, name: "location_2dsphere" }] })`
   (lines 44–52). Note the comment at lines 42–43 still claims this is "Not persisted in DB.
   Need to use mongosh" — **stale comment**; the command is now in the seed. Also note it is
   called on the outer `prisma` client, not the `transaction` client, while a transaction is open.
6. Map LTA records to Prisma fields; `location` = `{ type: "Point", coordinates: [Longitude, Latitude] }`
   (correct Mongo order).
7. `transaction.busStop.createMany`, `busService.createMany`, `busRoute.createMany`.

**Not upsert** — it is delete-all + bulk create (a full refresh). Because of `onDelete: Cascade`
on `BusRoute.busStop` and `BusStopSetting.busStop`, the `busStop.deleteMany` may also delete
user `BusStopSetting` rows (and thus saved settings) — inferred from the schema, **unverified
at runtime**.

### 3.3 How it is invoked
`Backend/package.json`: `"seed": "npx prisma db seed"` + `"prisma": { "seed": "ts-node prisma/seed.ts" }`.

---

## 4. Local MongoDB (`docker-compose-mongo.yml` + `init-mongo.sh`)

`Backend/docker-compose-mongo.yml` (9 lines):
- Single service `mongodb`, image `mongodb/mongodb-community-server:latest`,
  `container_name: mongodb`, `ports: ["27017:27017"]`,
  `command: ["--replSet", "replicaSet"]`,
  bind-mounts `./init-mongo.sh` read-only into `/docker-entrypoint-initdb.d/init-mongo.sh`.
- No `version:` key, no named volume, no healthcheck, no auth/keyfile.

`Backend/init-mongo.sh` (11 lines): bash script piping a heredoc into `mongosh`:
`rs.initiate({ _id: "replicaSet", members: [{ _id: 0, host: "mongodb:27017" }] })`, wrapped in
try/catch that prints "Replica set may already be initiated".

Reading notes (not executed):
- The replica-set member host is the **container name** `mongodb:27017`, which resolves inside
  the Compose network; from the host, connect via `localhost:27017` (usually with
  `directConnection=true` or `replicaSet=replicaSet`).
- Init scripts in `/docker-entrypoint-initdb.d` run only on first initialization of an empty
  data dir; re-running requires removing the container/data.
- A replica set is required for Prisma MongoDB transactions (and for `$transaction` in seed).

---

## 5. Test infrastructure

### 5.1 `Backend/jest.config.js`
```js
preset: "ts-jest", testEnvironment: "node",
coveragePathIgnorePatterns: ["/node_modules/"],
globalSetup: "./tests/prisma-environment-setup.ts",
globalTeardown: "./tests/prisma-environment-teardown.ts"
```
`Backend/package.json:33`: `"test": "jest --watch --all --detectOpenHandles"` (watch mode).

### 5.2 `tests/prisma-environment-setup.ts` (102 lines)
- `MongoMemoryReplSet.create({ replSet: { count: 2 } })` → `waitUntilRunning()` (a replica set is
  needed for Prisma Mongo + transactions).
- Takes the memory-server URI, forces database name `yasgbadevelopment`, sets
  `process.env.DATABASE_URL` to it.
- Instantiates `new PrismaClient()`, tests `$connect()`.
- Shell steps via `child_process.exec` (Unix-only, same class of problem as the package scripts):
  `rm -rf tmp && mkdir tmp`; `cat prisma/*.prisma > tmp/schemaCombined.prisma`;
  `npx prisma db push --schema=tmp/schemaCombined.prisma`.
- Then `exec('npx prisma generate --schema=tmp/schemaCombined.prisma')` is **not awaited** and the
  tmp folder is deleted immediately after (lines 71–73) → race between generate and cleanup.
- Drops the database, then seeds one user: `email: "test@example.com"`, `name: "Test User"`,
  `password: bcrypt.hash("hashedpassword123", 10)`.
- Returns `{ prisma, mongod }`.

### 5.3 `tests/prisma-environment-teardown.ts` (10 lines)
```ts
module.exports = async ({ prisma, mongod }) => {
  await prisma.$runCommandRaw({ dropDatabase: 1 });
  await prisma.$disconnect();
  if (mongod) await mongod.stop();
};
```
⚠️ A separate `globalTeardown` module does not receive `globalSetup`'s return value (Jest shares
state via globals, and the teardown argument is the Jest config), so `prisma`/`mongod` here are
expected to be `undefined` and the teardown would throw before stopping `mongod`. **Unverified**
(no test run possible).

### 5.4 How `mongodb-memory-server` is used (grep)
- Global Prisma replica set: `tests/prisma-environment-setup.ts:1,37`.
- Mongoose in-memory servers in individual suites: `util/TestUtility.ts:3,6-15`
  (`setupMongoTestDB`/`teardownMongoTestDB`), `middleware/auth.test.ts:1,10`,
  `routes/api/admin.test.ts:1,12`, `routes/api/busstops.test.ts:4,17`,
  `routes/api/auth.test.ts:4,16`.
- Commented-out usage: `models/Settings.test.ts:2,8`, `routes/api/settings.test.ts:4,16,19`.
- Dependency: `Backend/package.json:24` (`^10.0.0`), lockfile pins `10.0.0`.

So a jest run starts **both** a Prisma memory replica set (global) and per-file Mongoose memory
servers.

### 5.5 Suite inventory vs STRUCTURE.md
| File | State |
|---|---|
| `routes/api/auth.test.ts` | Active but references undefined `UserModel` (see §2.2); routes now use Prisma. |
| `routes/api/admin.test.ts` | Active; mocks `middleware/auth` and `models/User.ts`; uses `setupMongoTestDB`. |
| `routes/api/busstops.test.ts` | Active; seeds via Mongoose `BusStop` which no longer exists. |
| `routes/api/settings.test.ts` | Mongoose half fully commented (lines 1–232); active Prisma section (lines 234–271) mocks `PrismaSingleton` with the removed `getPrisma` API, requires `server.ts`, and logs in with plaintext `"hashedpassword123"` although setup stored a bcrypt hash → likely fails (code-reading only). |
| `models/Settings.test.ts` | Fully commented — no active model test. |
| `middleware/auth.test.ts` | Active; uses unimported global `User`. |

### 5.6 `Backend/tsconfig.json`
Target `es5`, module `commonjs`, `outDir: ./dist`, `esModuleInterop: true`,
`skipLibCheck: true`, `forceConsistentCasingInFileNames: true`. Strict mode is **not** enabled
(all strict flags commented out). No `include`/`exclude` → all TS files in the project.

---

## 6. Config inventory (every key/env var the backend reads)

Grep over `Backend/**/*.ts` for `config.get` / `config.<KEY>` / `process.env.*`; no matches in
`*.js` files. `Backend/config/` is gitignored (`*\config` in root `.gitignore:3`) and **absent
from this checkout** (glob found no files), as are `.env*` files, so actual values were not
inspectable.

| Key | Read in (file:line) | Access pattern |
|---|---|---|
| `mongoURI` | `db.ts:4` | `process.env.mongoURI ?? config.get("mongoURI")` |
| `jwtSecret` | `server.ts:52`, `users.ts:97`, `auth.ts:202` | `process.env.jwtSecret ?? config.get("jwtSecret")` |
| `LTADataMallAPI` | `busstops.ts:12`, `bus.ts:9`, `busroutes.ts:15`, `busservices.ts:16`, `admin.ts:17` | `process.env.LTADataMallAPI ?? config.get("LTADataMallAPI")` |
| `FACEBOOK_APP_ID` | `server.ts:69` | `process.env.FACEBOOK_APP_ID ?? config.FACEBOOK_APP_ID` |
| `FACEBOOK_APP_SECRET` | `server.ts:70-71` | `process.env.FACEBOOK_APP_SECRET ?? config.FACEBOOK_APP_SECRET` |
| `FACEBOOK_CALLBACK_URL` | `server.ts:72-74` | `process.env.FACEBOOK_CALLBACK_URL ?? config.FACEBOOK_CALLBACK_URL` |
| `FRONTEND_LINK` | `auth.ts:85` | `process.env.FRONTEND_LINK ?? config.FRONTEND_LINK` |
| `TOKEN_EXPIRY_DAYS` | `server.ts:95-96`, `server.ts:124-125` | `process.env.TOKEN_EXPIRY_DAYS ?? config.get("TOKEN_EXPIRY_DAYS")` |
| `TOKEN_EXPIRY_DAYS` (log only) | `db.ts:10` | direct property `configuration.TOKEN_EXPIRY_DAYS` |
| `MAX_DISTANCE_IN_METRES` | `busstops.ts:111` | direct property `config.MAX_DISTANCE_IN_METRES` (fallback for the `maxDistance` query param, parsed at lines 109–110) |
| `DATABASE_URL` | `prisma/schema.prisma:14` (via generated client); set in `tests/prisma-environment-setup.ts:51` | env only |
| `PORT` | `server.ts:4` | `process.env.PORT \|\| 8080` |
| `NODE_ENV` | `server.ts:33`, `classes/PrismaSingleton.ts:45`, `db.ts:10` (log) | env only |

README's `Backend/config/default.json` example (README lines 37–48) lists exactly:
`mongoURI`, `jwtSecret`, `LTADataMallAPI`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`,
`FACEBOOK_CALLBACK_URL`, `FRONTEND_LINK`, `TOKEN_EXPIRY_DAYS`, `MAX_DISTANCE_IN_METRES`.
It does **not** mention `DATABASE_URL`, `PORT`, or `NODE_ENV`.

---

## 7. Corrections / enrichments to the draft STRUCTURE.md

| STRUCTURE.md location | Draft says | Verified reality |
|---|---|---|
| §3.3 + §2 tree + AGENTS "Backend conventions" | "models in `Backend/models/` (`User.ts`, `Settings.ts`, `BusStopBuses.ts`, `DataMall/{BusStop,BusRoutes,BusServices}.ts`)" as Mongoose models | All Mongoose schemas are commented out; `BusStopBuses.ts` is a plain TS interface/class. **0 active Mongoose models.** |
| §3.3 | "Access via `classes/PrismaSingleton.ts`" | The `PrismaSingleton` class is fully commented out; the file exports a cached `PrismaClient` instance (`prisma`, default + named). |
| §3.3 | "README extra step: create a `2dsphere` index on `BusStop.location` in mongosh" | `seed.ts:44-52` now creates the index itself via `$runCommandRaw` (the mongosh step remains only as a fallback; the seed's own comment is stale). |
| §3.4 | "Route tests: `routes/api/{auth,admin,busstops,settings}.test.ts`; model tests: `models/{Settings}.test.ts`" | `models/Settings.test.ts` is 100 % commented out (no active test); `routes/api/settings.test.ts`'s Mongoose half is commented, only a Prisma section is active. Several suites reference models/exports that no longer exist (see §5.5). |
| §3.5 | Config list | Add `DATABASE_URL` (Prisma), `PORT`, `NODE_ENV`; note `MAX_DISTANCE_IN_METRES`, `FACEBOOK_*`, `FRONTEND_LINK` are read as direct `config.X` properties rather than `config.get(...)`. |
| §5.1 | "LTA DataMall API → `seed.ts` (+ legacy DataMall Mongoose models) → MongoDB" | The legacy DataMall Mongoose models are dead code; seed → Prisma only. |
| §3.3 | "Seed: `prisma/seed.ts` (bulk-loads LTA DataMall bus data)" | More precisely: delete-all + `createMany` in one 10-minute interactive transaction; no upsert; index creation inside the same callback but on the outer client. |
| §3.2 `/api/settings` | lists `PUT /` | Actual route is `PUT /update/all` (`settings.ts:71-72`); there is no `PUT /`. (Also `PUT /update`, `PUT /remove`, `DELETE /delete`, `GET /busStop/details/:direction/:code`, `POST /update/direction/code/track`, `POST /update/direction/code/untrack` are verified.) |
| §3.1 | Facebook strategy "profile lookup/creation in Prisma `User`" | Verified (`server.ts:84-140`), including `password: ""` on FB-created users. |

---

## 8. Unverified items / could not confirm

1. **Runtime test outcomes** — no shell allowed, so whether the suites pass/fail was not executed;
   §2.2/§5.5 breakage claims are code-reading inferences.
2. **Actual config values and `Backend/config/test.json`** — `Backend/config/` is absent from this
   checkout (gitignored). STRUCTURE's "`test.json` is `{}`" could not be verified here.
3. **node-config direct property access** (`config.FACEBOOK_APP_ID`, `config.MAX_DISTANCE_IN_METRES`,
   `configuration.TOKEN_EXPIRY_DAYS`) at runtime — node-config does expose top-level keys, but this
   was not executed.
4. **Prisma referential-action cascades during seed `deleteMany`** (whether saved `BusStopSetting`
   rows are wiped) — schema inference only.
5. **Index creation while an interactive transaction is open** (`seed.ts:44-52` uses the outer
   client) and whether MongoDB accepts it in that situation.
6. **Jest globalTeardown argument behavior** — based on Jest's documented behavior, not a run.
7. **Docker Compose init script execution** — depends on the image entrypoint; not started here.
8. **Whether `createMany` is supported for MongoDB by the installed Prisma 6.5 client** — docs say
   MongoDB `createMany` exists in recent versions; not executed.
9. **LTA pagination edge case** — a batch where both parallel requests fail silently ends the loop
   with partial data (code reading).
10. No `Backend/config/` or `.env` file exists in this checkout, so nothing in §6 was value-checked.
