# Backend API surface — swarm findings

> Area: **BACKEND API**. Verified by direct file reads only (no shell available in this
> session). Every claim below cites the file (and line numbers where useful). Runtime
> behaviour that would need an executed server/test run is marked *(unverified at runtime)*.
>
> Files read: `Backend/server.ts`, all of `Backend/routes/api/*.ts`,
> `Backend/middleware/{auth,isLoggedIn}.ts`, `Backend/classes/*.ts`, `Backend/util/*.ts`,
> `Backend/db.ts`, `Backend/prisma/{schema,user,setting,busstop,busstopsetting}.prisma`,
> `Frontend/app/classes/Enums.ts`, plus the route/middleware test files.

---

## 1. `Backend/server.ts` (177 lines)

### 1.1 Middleware chain (registration order)

| # | Middleware | Lines | Notes |
|---|---|---|---|
| 1 | `express.json()` | 49 | JSON body parser |
| 2 | `express-session({secret: process.env.jwtSecret ?? config.get("jwtSecret"), saveUninitialized:false, resave:false})` | 50–56 | **No `store` configured** → default in-memory `MemoryStore`; session secret reuses the JWT secret env var (`jwtSecret`) |
| 3 | `cookieParser()` | 57 | |
| 4 | `cors()` | 60 | fully permissive (all origins) |
| 5 | `passport.initialize()` | 63 | |
| 6 | `passport.session()` | 64 | depends on the session middleware above |

No error-handling middleware, no `helmet`, no rate limiting, no static files.

### 1.2 Startup / listen

- `const PORT = process.env.PORT || 8080` (`server.ts:4`).
- An async IIFE (`server.ts:30–45`) awaits `connectDB()` (Mongoose, `Backend/db.ts`) **unconditionally**, then calls `app.listen(PORT)` only when `process.env.NODE_ENV !== "test"` (`server.ts:33,41–43`).
- So even though every active route uses Prisma, the process still requires a working **Mongoose/Mongo** connection at boot (`connectDB` calls `process.exit(1)` on failure, `db.ts:11–15`). `Backend/db.ts` connects to `process.env.mongoURI ?? config.get("mongoURI")`.
- The HTTPS self-signed block is commented out (`server.ts:12–20, 34–38`).
- `module.exports = app` (`server.ts:177`) for Supertest.

### 1.3 Passport / FacebookStrategy (`server.ts:66–143`)

Options (`server.ts:67–76`): `clientID` = `process.env.FACEBOOK_APP_ID ?? config.FACEBOOK_APP_ID`, `clientSecret` = `…FACEBOOK_APP_SECRET`, `callbackURL` = `…FACEBOOK_CALLBACK_URL` (note: property access on `config`, not `config.get`), `profileFields: ["id","emails","name"]`.

Verify callback flow (`server.ts:77–141`):

1. Logs profile/email/accessToken/refreshToken.
2. `prisma.user.findFirst({ where: { email: profile.emails[0].value, socialId: profile.id } })` (84–89) — lookup is by **email AND socialId**.
3. If not found: compute `tokenExpiryDate = now + (process.env.TOKEN_EXPIRY_DAYS ?? config.get("TOKEN_EXPIRY_DAYS"))` days (92–97), `prisma.user.create` with `socialId, name: profile.name.givenName, email, token: accessToken, refreshToken, tokenExpiryDate, password: ""` (99–110), then re-fetch by email with `findFirstOrThrow` and `cb(null, user)` (112–118).
4. If found: recompute expiry and `prisma.user.update` by `id` setting `token, refreshToken, tokenExpiryDate` (121–137), `cb(null, updatedUser)`.

Serialization (`server.ts:145–161`): `serializeUser` puts the **whole user object** into the session (`done(null, user)`); `deserializeUser` re-fetches the Prisma user by `email` (`findUniqueOrThrow`) and `done(error, null)` on failure.

`TOKEN_EXPIRY_DAYS` default of `1` claimed in STRUCTURE.md §3.1 **cannot be verified here** — `Backend/config/*.json` is gitignored and not read.

### 1.4 Route mounts (`server.ts:164–171`)

`require("./routes/api/<name>").default` for: `auth`, `users`, `busstops`, `busroutes`, `busservices`, `bus`, `settings`, `admin`. Plus inline `GET /` health text `Server is on port ${PORT}` (`server.ts:173–175`).

---

## 2. Endpoint inventory (30 endpoints under `/api` + 1 root health route)

Legend for **Auth**: `–` = none; `auth` = `middleware/auth.ts` (`x-auth-token` + DB token lookup);
`passport` = Passport Facebook redirect flow. **Data**: P = Prisma, M = Mongoose, L = LTA DataMall HTTP, – = none.

### 2.1 `/api/auth` (`Backend/routes/api/auth.ts`) — 7 endpoints

| Method & path | Auth | Input | Data | Responses / behaviour |
|---|---|---|---|---|
| `GET /api/auth/test` | – | – | – | `200` JSON string `"OK"` (15–17) |
| `GET /api/auth/` | auth | `x-auth-token` header | P | Looks up `prisma.user.findUnique({where:{id:req.user.UserId}})` (22–31). `401 {msg:"No user is logged in"}` if none; `200 {msg:user}`; `500 {msg:"Server error"}`. **`req.user.UserId` does not exist on the Prisma user set by the middleware (field is `id`)** → likely 500 *(unverified at runtime)* |
| `GET /api/auth/facebook` | – | – | – | `passport.authenticate("facebook", {scope:["email"]})` → redirect to Facebook (46–49) |
| `GET /api/auth/facebook/callback` | passport | – | P | After FB auth: `req.session.save(...)` → `prisma.user.update` by email setting `token` (73–80) → `302 redirect` to `(process.env.FRONTEND_LINK ?? config.FRONTEND_LINK) + "?token=" + req.user.token` (84–91) |
| `GET /api/auth/checkTokenExpiry` | – | optional `x-auth-token` | P | Always `200`: no header → `{msg:"Token has expired",expired:true}` (103–107); token unknown → `{msg:"Cannot find user",expired:true}` (109–117); else compares `new Date()` vs `user.tokenExpiryDate` → `{expired:true|false}` (119–134) |
| `GET /api/auth/logout` | – | session cookie | – | `req.logout(); 200 json(true)` (140–143) |
| `POST /api/auth/signin` | – | body `{Email, Password}`; validators: `Email` isEmail, `Password` exists (148–156) | P | `400 {msg: errors.array()}`; `400 {msg:"Invalid Credentials"}`; `400 {msg:"Invalid Password"}` (bcrypt.compare); on success signs JWT `{user:{Id,IsAdmin}}` `expiresIn: 36000000` (seconds), stores it as `user.token` + `tokenExpiryDate = now + 36000000 s`, responds `{token}` (190–230); `500 {msg:"Server error"}` |

### 2.2 `/api/users` (`Backend/routes/api/users.ts`) — 3 endpoints, **no auth on any**

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/users/` | – | – | P | `findMany({})`; `404 {msg:"No user(s) found"}` if empty; `200 {msg, users}`; `500` (12–27) |
| `POST /api/users/` | – | body `{Name, Email, Password}`; validators Name non-empty, Email isEmail, Password ≥6 (29–38) | P | `400 {errors:[...]}`; `400 {errors:[{msg:"User already exists"}]}`; else gravatar URL + bcrypt hash → `prisma.user.create` (65–73); returns JWT `{token}` `expiresIn: 3600000` (1 h) (88–103). The `else` update branch (74–86) is **dead code** because of the earlier return |
| `DELETE /api/users/?email=` | – | query `email` | P | `req.query.email.toString()` (108) throws if absent (no try/catch in handler) → Express 500; `404 {msg:"User not found"}`; else `prisma.user.delete` → `200 {msg}` (107–128). The `422` branch (110–112) is **unreachable** |

### 2.3 `/api/busstops` (`Backend/routes/api/busstops.ts`) — 5 endpoints

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/busstops/?code=` | – | query `code` (required) | P | `req.query.code.toString()` (25) throws if missing → caught `500 "Server error"`; `prisma.busStop.findFirst({busStopCode})`; `404 {msg:"No bus stop with that code found"}`; `200 {busStop}` (23–43) |
| `GET /api/busstops/search?term=` | – | query `term` | P | `422` if missing (45–58); `prisma.busStop.findRaw` with `$or` regex (case-insensitive) over `description`, `roadName`, `busStopCode` (60–68); `200 {msg, details}` if truthy; `404 {msg, details:null}`; `500 {msg:"Server Error"}`. Note `[]` is truthy → 404 effectively unreachable |
| `GET /api/busstops/nearest?latitude=&longitude=[&maxDistance=]` | – | query lat/long required, maxDistance optional | P | `422` if lat or long missing (86–92); `prisma.busStop.aggregateRaw` `$geoNear` with `distanceField:"distance"`, `maxDistance: query ?? config.MAX_DISTANCE_IN_METRES`, near Point `[longitude, latitude]` (100–116); `200 {busStopsNearby}`; `404 {msg:"No bus stops nearby"}`; `500` (86–127) |
| `GET /api/busstops/:code` | – | path `code` | **L** | Calls `getBusStopDetails(code)` → `axios.get("http://datamall2.mytransport.sg/ltaodataservice/BusArrivalv2", {headers: {AccountKey: process.env.LTADataMallAPI ?? config.get("LTADataMallAPI")}, params:{BusStopCode}})`) (10–21, 129–143) → `200 {data}`; `500 {msg:"Server Error"}` |
| `POST /api/busstops/` | – | body `{BusStopCode, RoadName, Description, Longitude, Latitude}` all non-empty validators (145–154) | P | `400 {errors}`; `400` if code exists (178–187); `prisma.busStop.create` with `location: {Longitude, Latitude}` (189–200, `location` is `Json` in `busstop.prisma`); `200 {msg:"Created Bus Stop", busStop}`; `500` |

### 2.4 `/api/busroutes` (`Backend/routes/api/busroutes.ts`) — 3 endpoints, no auth

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/busroutes/:serviceNo/:busStopCode` | – | path params | P | `422` if missing (always present when matched); `prisma.busRoute.findMany({serviceNo, busStopCode}, orderBy distance asc)`; `200 {routes}`; `CatchError` → `500 "Server error"` (18–50) |
| `GET /api/busroutes/:serviceNo` | – | path | P | `findMany({serviceNo}, orderBy distance asc, include busStop.description)`; `200 {routes}` (55–81) |
| `GET /api/busroutes/` | – | – | P | `findMany({})`; `200 {routes}` (104–115) |

Commented: `POST /update` (auth + admin check) (83–102). Imported Mongoose model `BusRoutes` (8) is unused by active code. Active exported helper `getPromisesForAllBusRoutesFromLTADataMallAPI(res)` (162–192) fetches LTA `BusRoutes` in pages of 500 with 2 parallel requests and `Util.delay(100)`; not mounted on any route.

### 2.5 `/api/busservices` (`Backend/routes/api/busservices.ts`) — 1 endpoint

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/busservices/` | – | – | P | `prisma.busService.findMany({})`; `200 {services}`; `CatchError` (101–112) |

Commented: full `POST /update` Mongoose bulk upsert of LTA `BusServices` (27–99). Imports `mongoose`, `axios`, Mongoose `BusServices` model, `auth` (10) but none are used actively.

### 2.6 `/api/bus` (`Backend/routes/api/bus.ts`) — 1 endpoint

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/bus/details/:busStopCode/:serviceNo` | – | path params (both required by URL even though the doc comment says serviceNo may be omitted) | **L** | `details(busStopCode, serviceNo)` → `axios.get(BusArrivalv2, {headers:{AccountKey}, params:{BusStopCode, serviceNo}})` (18–28) → `200 {msg:"Succesfully get bus arrival time", data}`; `CatchError` (36–55) |

### 2.7 `/api/settings` (`Backend/routes/api/settings.ts`) — 8 endpoints, **all `auth`**

Imports `Direction` from `./../../../Frontend/app/classes/Enums` (line 1) — a backend→frontend source import; enum values are `GoingOut`/`GoingHome` (`Frontend/app/classes/Enums.ts:1-4`).

| Method & path | Body / params | Responses |
|---|---|---|
| `GET /api/settings/` | – | `prisma.setting.findFirst({userId}, include settingsSchema → goingHome/goingOut → busStop + busStopServices.busService)`. None → **`200 {settings:null, msg:"There are no settings for this user."}`** (50–58); else `200 {msg, settings}` (61–64). No try/catch |
| `PUT /api/settings/update/all` | `{settings:{GoingOut: string[], GoingHome: string[]}}` | `prisma.setting.upsert` by userId; on update `goingOut/goingHome: {set:[], create: codes.map(busStop connect)}` (81–131); `200 {msg:"Successfully updated settings."}`; `500 {msg:"Something went wrong."}` |
| `PUT /api/settings/update` | `{code, GoingOut}` | Finds busStop by code → `404 {error:"Bus stop not found"}`; upsert Setting + `connectOrCreate` BusStopSetting (`@@unique([busStopId,userId])`) into `goingOut` or `goingHome`; `200 {msg, settings}`; `500 {error:"Failed to update settings"}` (146–250) |
| `PUT /api/settings/remove` | `{code, GoingOut}` | Finds busStop → 404; `prisma.setting.update({where:{userId}, data: settingsSchema.update.{[goingOut|goingHome]:{deleteMany:{busStopId}}}})`; `200 {msg, settings}`; `500` (255–293) |
| `DELETE /api/settings/delete` | – | 404 if no Setting; then `busStopSetting.deleteMany`, `settingSchema.deleteMany`, `setting.deleteMany` (all by userId); `200 {msg:"Successfully deleted settings", settings:null}`; `500` (298–337) |
| `GET /api/settings/busStop/details/:direction/:code` | path `direction` (`GoingOut`/`GoingHome`), `code` | Complex nested `prisma.setting.findFirst` + `prisma.busRoute.findMany({busStopCode:code})`; builds `IBusStopBuses[] {busStopCode, busService, tracked}` where `tracked` defaults true when no details/tracked list, else checks serviceNo membership in `busStopServices` (351–420); `200 {msg, data}` (425–440). No try/catch |
| `POST /api/settings/update/direction/code/track` | `{code, direction, serviceNo}` | camelCases direction; Setting → 404; BusStop; BusStopSetting (with services) → 404 `"Bus stop setting not found. Please add the bus stop first."`; finds BusRoute by code+serviceNo, BusService by serviceNo+direction, existing BusStopService; **only `goingOut` branch updates** (533–588) via `goingOut.upsert` adding a busStopService connect/create; always `200 {msg, settings}` (590–595). No try/catch |
| `POST /api/settings/update/direction/code/untrack` | `{code, direction, serviceNo}` | Same lookups; 404 if no existing BusStopService `"Bus service might already have been untracked"`; **only `goingOut` branch deletes** the BusStopService (691–720); `200 {msg, settings}` (722–727). No try/catch |

### 2.8 `/api/admin` (`Backend/routes/api/admin.ts`) — 2 endpoints

| Method & path | Auth | Input | Data | Responses |
|---|---|---|---|---|
| `GET /api/admin/` | – | – | – | `200 {msg:"Ok"}` (20–22) |
| `PATCH /api/admin/setAdmin` | auth | body `{Email, IsAdmin}`; validators Email isEmail, IsAdmin isBoolean (89–97) | P | Checks `req.user.IsAdmin` → `403 {msg:"You must be an admin to do this"}` (101–106); `422 {msg: errors.array()}`; `prisma.user.update({where:{email}, data:{isAdmin}})`; `200 {msg}`; `404` branch unreachable (update throws P2025 first) → `500 {msg:"Something went wrong."}` (112–129) |

Commented: `PUT /UpdateBusStopList` (auth + admin) (27–84). **Active exported helpers** at the bottom: `getPromisesForAllBusStopsFromLTADataMallAPI` (175–205) and `getPromisesForAllBusServicesFromLTADataMallAPI` (207–237) — LTA HTTP paging helpers, not mounted. Mongoose `BusStop`/`User` imports are used only in commented code/tests.

### 2.9 Root

| Method & path | Auth | Data | Response |
|---|---|---|---|
| `GET /` | – | – | `200` text `Server is on port ${PORT}` (`server.ts:173–175`) |

---

## 3. Auth middleware details

### `Backend/middleware/auth.ts` (default export `Auth`, imported as `authMiddleware`)

- Token source: **`x-auth-token` request header only** (`auth.ts:14`) — no Bearer scheme, no cookie.
- **JWT is not verified.** `jwt`/`config` are imported but the `jwt.verify(...)` block is commented out (63–70). Instead:
  1. No token → `401 {msg:"No token provided. Authorization denied."}` (18–24).
  2. `prisma.user.findUnique({where:{token}})` (27–29) — treats the header value as the stored opaque token string.
  3. No user → `401 {msg:"Token is not valid. It might have expired. Please relogin."}` (33–38).
  4. `user.tokenExpiryDate > new Date()` → `req.user = user; next()` (40–47); otherwise `401 {msg:"Token has expired. Please re-login."}` (50–53).
  5. Fallthrough `500 {msg:"There is some issue with the request."}` (55–57); `catch` → `401 {msg:error.message}` (58–61).
- Sets `req.user` to the full **Prisma User** object (fields per `user.prisma`: `id`, `name`, `socialId`, `email`, `password`, `avatar`, `isAdmin`, `token`, `refreshToken`, `tokenExpiryDate`, …) — **not** the JWT payload shape `{Id, IsAdmin}` used by `/api/auth` GET and `/api/admin` PATCH.

### `Backend/middleware/isLoggedIn.ts`

- 9 lines: `if (req.user) next(); else 401 {msg:"Not logged in"}`.
- **Not imported anywhere** (grep across `Backend/`: only its own definition). It is a Passport-session guard but is currently dead code.

---

## 4. `Backend/classes/` and `Backend/util/`

| File | Purpose / API |
|---|---|
| `classes/PrismaSingleton.ts` | **Not a singleton class anymore** — the original class is fully commented out (1–31). Active code (33–49): `export const prisma = globalForPrisma.prisma ?? new PrismaClient({log:["error","warn"]})`, cached on `global` when `NODE_ENV !== "production"`, plus `export default prisma`. Consumers do `import prisma from "../../classes/PrismaSingleton"` (or as `PrismaSingleton`). |
| `classes/StandardAPIResponse.ts` | Field-only class `{Result:any; Message:string; Code:string}` — no constructor/methods. **Unused anywhere in Backend** (grep: only its own definition). |
| `classes/StandardAPIError.ts` | Field-only class `{Result:any; ErrorMessage:string; ErrorCode:string}`. **Unused anywhere in Backend** (grep: only its own definition). |
| `util/Util.ts` | `Util.delay(ms=1000): Promise<void>` via `setTimeout`. Used by the LTA paging helpers. |
| `util/ErrorUtil.ts` | Default export `{CatchError}`; `CatchError(error,res)` logs `error.message` and `res.status(500).send("Server error")`. Used in busroutes/busservices/bus. |
| `util/TestUtility.ts` | `setupMongoTestDB()` (MongoMemoryServer + mongoose.connect), `teardownMongoTestDB(server)`, type `RouteConfig {path, router}`, `createTestAppWithRoutes(routers)` — builds an Express app with `express.json()` and **`app.use(Auth)` globally** before mounting routers. Note the test helper still targets Mongoose, while the auth middleware it mounts is Prisma-based. |

---

## 5. Corrections / additions needed in `STRUCTURE.md` §3.1–3.2

### §3.1 (`server.ts`)

1. **"Prisma is used per-route via the singleton"** → Prisma is accessed via a shared `PrismaClient` instance exported from `classes/PrismaSingleton.ts` (global-cached in non-production); the old singleton class is commented out. Suggest: *"Prisma is used per-route via a shared PrismaClient exported from `classes/PrismaSingleton.ts` (global-cached outside production; the old singleton class is commented out)."*
2. **Add:** `connectDB()` (Mongoose) is still awaited at startup even though all active API routes use Prisma — the process still requires a Mongoose/Mongo connection (`server.ts:30–45`, `db.ts`).
3. **Add:** `express-session` has no `store`, so it uses the default in-memory `MemoryStore` (not production-suitable). Session secret is `process.env.jwtSecret ?? config.get("jwtSecret")`.
4. **FacebookStrategy detail:** the lookup is by `email` **AND** `socialId`; on every login it updates `token`, `refreshToken`, `tokenExpiryDate` on the user; new users are created with `password: ""` and `name: profile.name.givenName` (`server.ts:84–140`). `serializeUser` stores the entire user object in the session and `deserializeUser` re-fetches by email (`server.ts:145–161`).
5. **Unverifiable:** the "TOKEN_EXPIRY_DAYS default 1" claim — `Backend/config/*.json` is gitignored, so no default can be confirmed from the repo. Mark as *(unverified)* unless the config file is inspected locally.
6. **Minor:** `FACEBOOK_*` options are read as properties (`config.FACEBOOK_APP_ID`) rather than `config.get(...)` (`server.ts:69–74`).

### §3.2 (routes table)

1. **`/api/auth` row:** `POST /` (register/login-ish, line 148) is wrong → it is **`POST /signin`** (`auth.ts:148–149`). Also worth noting `GET /api/auth/checkTokenExpiry` is unauthenticated and always returns `200` with `{expired: boolean}`.
2. **`/api/settings` row:** missing **`PUT /update/all`** (`settings.ts:71–72`). The row should list 8 endpoints: `GET /`, `PUT /update/all`, `PUT /update`, `PUT /remove`, `DELETE /delete`, `GET /busStop/details/:direction/:code`, `POST /update/direction/code/track`, `POST /update/direction/code/untrack`. All are guarded by `authMiddleware`. Also `GET /` returns **`200 {settings:null}`**, not 404, when the user has no settings (`settings.ts:50–58`).
3. **`/api/busstops` row:** `GET /` requires a `?code=` query (`busstops.ts:25`); `GET /:code` does **not** hit the DB — it proxies LTA DataMall `BusArrivalv2` via axios (`busstops.ts:15–21,129–143`). `POST /` writes to Prisma with `location: {Longitude, Latitude}` (`Json` field).
4. **`/api/busroutes` row:** all three endpoints are public (no auth) and Prisma-only; the commented `POST /update` is the only auth-gated one (`busroutes.ts:83–102`).
5. **`/api/busservices` row:** correct as written (`GET /` only; `POST /update` commented out at `busservices.ts:27–99`).
6. **`/api/bus` row:** `serviceNo` is a required path segment even though the code comment says it may be omitted (`bus.ts:33–36`).
7. **`/api/admin` row:** `PATCH /…` (line 89) → **`PATCH /setAdmin`** (`admin.ts:89–90`). The commented-out bus-stop refresh is `PUT /UpdateBusStopList` (`admin.ts:27`). `GET /` is public and just returns `{msg:"Ok"}`.
8. **Auth guard sentence ("Auth guard: middleware/auth.ts … and middleware/isLoggedIn.ts"):** `isLoggedIn.ts` is **not used anywhere** in the backend (grep: only its own file). Only `authMiddleware` is mounted (auth GET `/`, all 8 settings endpoints, admin `PATCH /setAdmin` = 10 endpoints); the Facebook routes use Passport instead.
9. **Add:** the auth middleware does **not** verify the JWT signature — it looks the `x-auth-token` value up as `user.token` in Prisma and compares `tokenExpiryDate` (`middleware/auth.ts:14–53`; JWT verify code commented at 63–70). The JWT signed in `/signin` and `POST /users` is only stored as `token` (signin) and never cryptographically checked.
10. **Add:** no `/api/users` endpoint has an auth guard, and neither does `POST /api/busstops`, `GET /api/admin`, or any bus-stop/route/service read endpoint.
11. **Optional:** imported Mongoose models in `busroutes.ts` (`BusRoutes`), `busservices.ts` (`BusServices`), `admin.ts` (`BusStop`, `User`) are vestigial — no active route uses Mongoose.

### Bugs noticed while verifying (not STRUCTURE.md claims; flag for the owner)

- `GET /api/auth/` uses `req.user.UserId` (`auth.ts:25`), but `authMiddleware` sets a Prisma user whose PK field is `id` → the `findUnique` gets `id: undefined` → likely 500 *(unverified at runtime)*.
- `PATCH /api/admin/setAdmin` checks `req.user.IsAdmin` (`admin.ts:102`), but the Prisma field is `isAdmin` (`user.prisma:9`) → the check is always falsy → **403 for every real user** *(unverified at runtime)*. The admin test masks this by mocking `Auth` with `{IsAdmin: true}` (`admin.test.ts:61–66`).
- Settings track/untrack endpoints only act when `direction == "GoingOut"`; a `GoingHome` request returns 200 with `settings: undefined` and changes nothing (`settings.ts:533, 691`).
- `PUT /api/settings/update/all`'s `create` branch creates empty goingOut/goingHome arrays (ignores the posted body) when no Setting exists (`settings.ts:109–121`).
- Several async handlers lack try/catch (`settings.ts` GET and busStop/details/track/untrack) → rejected Prisma promises are not converted to JSON errors under Express 4.
- `Backend/routes/api/auth.test.ts` references an undefined `UserModel` (lines 31, 41, 90) and Mongoose-era fields (`Email`, `Password`, `UserId`, `IsAdmin`) while the route is Prisma-based; `Backend/middleware/auth.test.ts` mocks the Mongoose `User` model for a Prisma middleware; the active test in `settings.test.ts` expects `404` from `GET /api/settings` while the route returns `200`. These tests look stale relative to the Prisma migration.

---

## 6. Unverified / cannot verify in this session

- Runtime behaviour of every "likely 500/403" claim above (needs an executed test/server; shell is unavailable).
- `TOKEN_EXPIRY_DAYS` default value and all other config values (`Backend/config/*.json` is gitignored).
- Whether the 2dsphere index on `BusStop.location` exists (needed by `/nearest`; README step).
- Whether `POST /api/auth/signin`'s `jwt.sign` callback `throw error` surfaces correctly (async callback) *(unverified at runtime)*.
- `req.logout()` with no callback under the installed Passport version (Passport 0.6+ requires a callback) *(unverified at runtime)*.
