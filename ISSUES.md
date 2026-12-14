# ISSUES.md — noted during the per-stop bus-tracking feature (2026-12-14)

Items the owner may want to resolve later. Nothing here blocks the feature;
backend and frontend suites are green (see STRUCTURE.md §17).

## Fixed in this change (pre-existing breakage found while verifying)

- **Backend Jest parallelism corrupted shared fixtures.** Global setup provisions
  one in-memory replica set for all workers, while
  `prismaSingleton.integration.test.ts` truncates every collection and
  `me.test.ts` hardcodes the same stop codes — parallel runs failed
  nondeterministically. `Backend/jest.config.js` now sets `maxWorkers: 1`.
  A per-worker database would be the bigger long-term fix.
- **Frontend GoingOut/GoingHome tests rendered `useSelector` screens without a
  Redux Provider** (known-stale per STRUCTURE §4.4) — now wrapped in a Provider
  with a fake store whose `getState` returns a stable reference (a fresh
  object/array per call makes `useSelector` loop until OOM).
- **Frontend ModalAdder test hung ~2 minutes** on `jest.useFakeTimers()` +
  un-awaited `waitFor`; also used jest-dom `toBeVisible` on RN elements.
  Timers removed, assertions now awaited and RN-appropriate.
- **BusStopSaved/BusInformation tests** hit native-module gaps (expo-asset /
  expo-file-system / real API URL) — mocked at the test level.
- **AsyncStorage manual mock** used `jest.fn` implementations that Jest clears
  between tests, crashing redux-persist timer writes on `.catch`. Mock is now
  plain async functions.
- **Frontend Jest workers OOMed** at the default worker count
  (`Frontend/jest.config.js`: `maxWorkers: 2`, `workerIdleMemoryLimit: 1GB`).
- **Stale snapshots** in 7 suites (verified failing before this change for
  BusStop/BusStopSaved) were regenerated after inspecting diffs.

## Open items for the owner

1. **A stop cannot be saved in both Going Out and Going Home.**
   `BusStopSetting @@unique([busStopId, userId])` is a single row belonging to
   one direction list (pre-existing schema). Track/untrack now returns 404 for
   the wrong direction instead of silently moving the stop. Supporting the
   same stop in both lists needs a schema decision (per-direction row or a
   `direction` field) — separate change.
2. **`PUT /api/me/settings` (update-all) wipes per-stop tracking.** It deletes
   and recreates `BusStopSetting` rows, resetting `trackingConfigured` to
   false (stop falls back to "track everything"). The FE caller
   (`UpdateSettings`/`SaveSettings`) is currently only referenced from
   commented-out code; fix by preserving rows or accept the reset explicitly.
3. **Existing deployments must run `yarn db` + `yarn generate`** after pulling
   the schema change (new `BusStopSetting.trackingConfigured`). Legacy rows
   default to `false`; stops with existing explicit tracked rows keep them
   (rows win over the flag), never-toggled stops now default to tracking every
   bus through the stop.
4. **Display filtering trusts DB `BusRoute` data.** Once any bus is explicitly
   tracked at a saved stop, the Going Out/Home card shows only tracked
   services; a service arriving via LTA but missing from seeded routes would
   be hidden there (it still shows when nothing is explicitly tracked).
   Re-seeding on route changes mitigates.
5. **Concurrent saves for the same stop** are a read-modify-write sync
   (transaction wraps the writes, not the read). The FE now saves sequentially
   on modal close with all switches disabled, so the remaining race is two
   devices/sessions toggling the same stop at once; last writer can win.
   Revisit with a transaction/lock if it ever surfaces.
6. **Untrack is now idempotent (200)** where it previously 404'd with
   "might already have been untracked" — deliberate for toggle semantics.
   404 remains for missing settings/stop/route/service and wrong-direction
   stops. OpenAPI drift check still passes.
7. **Not verified on a device/emulator.** Android native build was not run in
   this (long-named) worktree per the known CMake path-length issue in
   AGENTS.md. Please smoke-test the Tracking overlay on device (needs
   `adb reverse tcp:8080 tcp:8080` + logged-in user; toggles require auth).
8. **FE Jest still prints a worker force-exit/open-handle warning** (leaked
   intervals from components rendered without unmount in tests). Suites pass;
   `--forceExit` was used for local verification runs.
9. **Backend Jest on Windows prints post-run `ECONNRESET`/teardown noise**
   after PASS (pre-existing); judge by the `Tests:` summary line.
