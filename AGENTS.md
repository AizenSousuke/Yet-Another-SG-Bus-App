# AGENTS.md — instructions for AI coding agents in this repo

This file tells any AI agent (Orca workers, coding assistants, subagents) how to
work in **YASGBA** (MERN-variant monorepo: MongoDB + Express + React Native/Expo +
Node 18, TypeScript on both sides). Read `STRUCTURE.md` first for the codebase map
(swarm-verified 2026-12-09; see its §10).

**Precedence:** the user's instructions in the current conversation override this
file. When in doubt, ask the user — do not guess on scope, commits, or merges.

---

## ⛔ Golden rules (non-negotiable)

1. **NEVER commit, push, or open a merge request on your own.**
   When your work is finished and verified (tests/build run), STOP. Summarize:
   what changed (files), what you verified, and your proposed branch name +
   commit message(s) + MR title/body. Then **ask the user**: *"Ready to commit?"*
   and wait for an explicit yes in this conversation. Approval for one commit
   does not carry over to later work — ask again each time.
2. **One feature = one branch = one git worktree.** Never implement features
   directly in the main checkout or on a shared/base branch (see §Git workflow).
3. **Never commit secrets or local config:** `Backend/config/*`, `.env*`,
   `Frontend/app.config.js`, `node_modules/` are gitignored — keep them that way.
   Never hardcode tokens, passwords, or API keys in code.
4. **No destructive git without asking:** no `force-push`, no rebasing shared
   branches, no amending published commits, no deleting branches/worktrees you
   didn't create, no `git reset --hard` on uncommitted user work.

---

## Repository layout (summary — details in STRUCTURE.md)

```
Backend/    Express 4 + TypeScript API (port 8080)
            server.ts · routes/api/* · middleware/ · classes/ (exports shared PrismaClient)
            prisma/ (8 Prisma models, schema-per-model + seed.ts) · models/ (DEAD Mongoose, commented out) · util/
Frontend/   Expo 50 / React Native 0.73 app — TRUE entry is index.js (Provider+PersistGate) → App.tsx
            App.tsx · app/{screens,components,api,redux,context,classes,interfaces}
```

- Yarn everywhere; **three** `yarn.lock` files (root, `Backend/`, `Frontend/`).
- ⚠️ Root `yarn start`/`yarn backend` are **broken** (they run `nodemon server.js`, which doesn't exist —
  only `server.ts`; working entry is `cd Backend && yarn start`). Root scripts mostly use lowercase
  `cd backend`/`cd frontend` while the dirs are `Backend`/`Frontend`.
- Node 18.18 (root `engines`; CI pins 18.15).

## Stack conventions

### Backend (`Backend/`)
- Routes live in `routes/api/<resource>.ts`, mounted in `server.ts` under `/api/<resource>`
  (30 endpoints; only 10 auth-guarded — `GET /api/auth/`, all `/api/settings*`, `PATCH /api/admin/setAdmin`).
- **Prisma is the only active ORM.** All DB routes use the shared `PrismaClient` exported from
  `classes/PrismaSingleton.ts` (the old singleton class is commented out). Mongoose remains only as the
  startup connect in `db.ts`; every schema in `models/` is commented-out dead code (except
  `BusStopBuses.ts`, a plain TS type). Don't write new Mongoose models; don't "fix" commented ones
  without checking whether anything imports them (some test files do — and are stale/broken for it).
- Auth: `middleware/auth.ts` reads `x-auth-token`, looks it up as `user.token` in Prisma, and checks
  `tokenExpiryDate` — **JWT signatures are never verified** (verify block commented out). Don't assume
  standard JWT middleware semantics. `middleware/isLoggedIn.ts` is dead code (never imported).
- Response shapes: `classes/StandardAPIResponse.ts` / `StandardAPIError.ts` exist but are **unused**
  field-only classes; `util/ErrorUtil.ts` (`CatchError`) and `util/Util.ts` (`delay`) are the live helpers.
- Config comes from `Backend/config/*.json` (`config` package) with env overrides
  (`mongoURI`, `jwtSecret`, `LTADataMallAPI`, `FACEBOOK_*`, `TOKEN_EXPIRY_DAYS`, `MAX_DISTANCE_IN_METRES`,
  plus env-only `DATABASE_URL` for Prisma, `PORT`, `NODE_ENV`). Never add new secrets to git.
  Note `db.ts` logs the raw connection string — pre-existing wart, don't imitate it.
- Prisma schema is split one-model-per-file in `prisma/`; `yarn generate`/`yarn db`
  concatenate them (**Unix-only scripts**: `rm -rf`/`cat` — use Git Bash/WSL on Windows).
- Pre-existing style has heavy `console.log` — don't add more in new code.

### Frontend (`Frontend/`) — React Native, not web React
- Entry chain: `index.js` (Redux `Provider` + `PersistGate`) → `App.tsx` (legacy contexts + navigation).
  Screens in `app/screens/`, reusable UI in `app/components/` (overlay features keep their
  `ComponentName/index.ts` barrel pattern). `screens/BusStopDetails.tsx` is an unregistered stub.
- **All backend calls go through `app/api/api.ts`** (single axios instance, token interceptor). Don't create
  ad-hoc `fetch`/axios calls in components. Known dead/mismatched calls there (verified): `TrackBusAtBusStop`
  (posts to singular `/setting/...`, never called), `GetBus` (no backend route), `GetBusStopList` (omits
  required `?code=`) — fix or delete only as part of a scoped change.
- State: **Redux Toolkit slices only** (`app/redux/features/*`; store = `home` + `busStop` + `settings`,
  persisted). Legacy `app/redux/actions/` + `reducers/` are **dead code** (not wired into the store, imported
  by nothing) — don't extend them. `settingsSlice` is registered but its actions are never dispatched.
  `app/context/AuthContext|SettingsContext` (legacy JS) are still actively consumed — keep in sync with slices if you touch auth/settings.
- Types in `app/interfaces/`; domain classes in `app/classes/` (`Enums.Direction`: `GoingOut` | `GoingHome`).
  `UserData`/`SettingsData`/`hooks/useLocalStorage.js` are dead code.
- Config comes from Expo `Constants.expoConfig.extra` (`BACKEND_API`, `TOKEN`, `MAX_DISTANCE_IN_METRES`)
  defined in the gitignored `app.config.js` (absent in a fresh checkout; README wrongly calls it
  `app.config.json`). `MAPBOX` in that snippet is a dead key — no code reads it.
- Dev loop: emulator/device + `adb reverse tcp:8080 tcp:8080` so the app can reach the backend.
- ⚠️ **Android native builds + long Windows paths:** `yarn build-development` /
  `expo run:android` / `gradlew assembleDebug` fail in long-named Orca worktrees
  (e.g. `…\dev-nik-docs-structure-and-agents\`) with CMake `CMAKE_OBJECT_PATH_MAX`
  (250 chars) / Ninja “manifest still dirty” errors in
  `node_modules/expo-modules-core/android/.cxx/…`. **Build Android only from a
  short-named worktree** (folder name ≲8 chars, e.g. `…\mern-stack\fix\` — verified
  BUILD SUCCESSFUL + 179 MB debug APK there, 2026-12-11) or the shorter main
  checkout path, with a *real* (non-junction) `Frontend/node_modules` under that
  short path. Long-named worktrees remain fine for Backend/Docs/typecheck/Jest
  work (no CMake). Node is pinned to 22.24.0 (`.nvmrc`) — see Commands cheat sheet.

## Commands cheat sheet

```bash
# install (root postinstall installs Backend + Frontend as well; note its mixed-case cd bug on Linux)
yarn install
cd Backend && yarn install
cd Frontend && yarn install

# run — ⚠️ root `yarn start` / `yarn backend` are BROKEN (target missing server.js)
cd Backend && yarn start     # API :8080 (nodemon + TS) — the working backend entry
yarn frontend                # adb reverse + Expo dev-client (Android)
yarn start-local             # full stack in order: Docker Desktop if closed → compose up (mongo+init+seed, waits for seed) → backend :8080 → emulator → Expo :8081 (scripts/start-local.mjs); add --reuse-mongo to skip compose+seed when the mongo container is already running

# backend DB lifecycle (Git Bash/WSL on Windows — scripts use rm/cat)
docker compose -f Backend/docker-compose-mongo.yml up -d   # replica set auto-initiated (prefer over README docker run)
cd Backend && yarn generate && yarn db && yarn seed         # seed creates the 2dsphere index itself

# tests (scripts use --watch — prefer one-shot runs)
cd Backend  && npx jest --watchAll=false    # ⚠️ NOT reliably green: stale suites (undefined UserModel,
                                            # commented Settings.test.ts, Unix-only global setup, broken teardown)
cd Frontend && npx jest --watchAll=false    # component/screen/slice tests (jest-expo); some look stale
cd Frontend && npx detox test -c android.emu.release  # E2E (needs emulator + built APK)
```

**Verify before declaring done:** run the affected test suite (and TypeScript compile via the dev server /
`npx tsc --noEmit` where a `tsconfig.json` exists — both packages have one). Report exactly what you ran
and the result; never claim tests pass without running them. If a suite is pre-existing-broken, say so with
evidence instead of silently skipping it.

---

## Git workflow — worktree per feature, merge request per feature

### Why
Isolation: experiments and parallel agents never pollute the main checkout, and
every feature lands through a reviewable merge request (MR/PR).

### 1. Create the worktree + branch (before writing code)

```bash
git fetch origin
git branch -a                      # confirm base branch + naming convention in use
                                   # (repo history uses e.g. dev-nik/feature/<slug>)

# from the main checkout:
git worktree add ../<repo>-<slug> -b <branch-name> origin/<base-branch>
# example: git worktree add ../yasgba-feature-nearest-stop -b dev-nik/feature/nearest-stop origin/main
```

- `<base-branch>`: the repo's default branch (confirm, don't assume — check
  `git remote show origin` / existing branches first).
- Branch naming: follow the convention already in the repo; otherwise
  `feature/<short-kebab-slug>` (use `fix/`, `docs/`, `test/` prefixes where apt).
- Work **only inside the new worktree** from now on. Install deps there
  (`yarn install` in root/`Backend`/`Frontend` as needed) and recreate local
  config if the new worktree lacks it (`Backend/config/default.json`,
  `Frontend/app.config.js` — copy from your main checkout, never commit them).
- One worktree = one feature. Bugfix on top of a feature → its own worktree.

### 2. Implement + verify (inside the worktree)

```bash
git status                         # see your changes; nothing pre-existing should appear
# ...edit code, add/update tests...
# run affected tests (see cheat sheet) and fix failures
```

- Keep changes scoped to the feature; don't refactor unrelated code in the same MR.
- Update `STRUCTURE.md` if you add/remove/move significant modules, routes, or scripts.
- Match surrounding style (tabs in TS files, existing naming, response helpers).

### 3. STOP and ask before committing ⛔

When done and green, present to the user:

- branch name + worktree path
- files changed (`git status --short`, `git diff --stat`)
- test/build results actually observed
- proposed commit message(s) — **Conventional Commits:** `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:` (+ scope, e.g. `feat(busstops): …`)
- proposed MR title/body

Then ask: **"Ready to commit and open a merge request?"** — and wait.

### 4. Only after explicit approval: commit, push, open MR

```bash
git add -p                         # or add specific files; never `git add -A` blindly
git commit -m "feat(scope): imperative summary"   # atomic commits, one concern each
git push -u origin <branch-name>

# GitHub (repo has .github/workflows):  gh pr create --base <base> --title "..." --body "..."
# GitLab (if remote is GitLab):         glab mr create --source-branch <branch> --target-branch <base> --title "..." --fill
```

- Confirm which forge the `origin` remote actually is before choosing the command.
- MR/PR body should include: what & why, how verified (tests run + results),
  screenshots for UI changes, and any config/DB steps reviewers must replicate.
- **Never merge your own MR**, and never push straight to the base branch.

### 5. After merge: clean up

```bash
git worktree remove ../<repo>-<slug>    # from the main checkout, after MR is merged
git branch -d <branch-name>             # local cleanup; remote branch per forge settings
```

If the MR is closed without merging, ask the user before deleting anything.

### Parallel/Orca workers
- Each dispatched worker gets **its own worktree** (created as in step 1) and must
  follow the same rule: finish, verify, report back — **no commits**.
- The coordinator (not workers) asks the user for commit approval, then commits
  or dispatches a follow-up. Workers report: worktree path, branch, files changed,
  verification results, and blockers.
- Workers must not use `orca` destructive git commands on worktrees/branches they
  didn't create without coordinator approval.
- Swarm research tip (used 2026-12-09): when workers research in parallel in the
  *same* checkout, have each write its own `.swarm/<area>.md` partial (no shell/git,
  no commits); the coordinator merges verified corrections into `STRUCTURE.md`.

---

## Safety & quality checklist (before asking to commit)

- [ ] `git status` in the worktree shows only intended files (no config/.env/node_modules sneaking in)
- [ ] Affected tests run and passing — or pre-existing breakage evidenced, not hidden
- [ ] No new `console.log`, hardcoded secrets, or absolute local paths added
- [ ] `STRUCTURE.md` updated if structure changed
- [ ] Changes scoped to the one feature; no unrelated refactors
- [ ] Commit message(s) + MR title/body proposed to the user — awaiting approval

## Swarm provenance (2026-12-09)

The agent shell wedged (Orca CLI unreachable: `orca skills get orchestration` and even
trivial `Write-Output` probes produced zero output and timed out). Owner chose
"Both: local now + swarm later", then instructed to skip all Orca shell commands.
A 4-worker native subagent swarm (backend API, backend data, frontend,
tooling/tests/deploy) verified `STRUCTURE.md` by direct reads only (partials in
`.swarm/*.md`); corrections are merged into `STRUCTURE.md` §1–10 and this file —
still under the no-commit rule above. Runtime-unverified claims are marked as such
in `STRUCTURE.md` §10; re-verify with a working shell before relying on them.
