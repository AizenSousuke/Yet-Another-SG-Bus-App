// start-local: bring the whole dev stack up in order —
//   Docker Desktop (if closed) -> docker compose (Mongo + init + SEED)
//   -> wait for mongo-seed exit -> backend :8080 -> Android emulator ->
//   Expo dev-client (Metro :8081). Ctrl+C stops backend + frontend
//   (containers and emulator keep running; stop them with
//   `docker compose -f Backend/docker-compose-mongo.yml down` and by
//   closing the emulator window).
//
// Env overrides: START_LOCAL_SKIP_EMULATOR=1, START_LOCAL_AVD=<name>.
// Reuse mode: `yarn start-local --reuse-mongo` (or START_LOCAL_REUSE_MONGO=1)
// skips `compose up` + seeding when the backend-mongodb-1 container is
// already running, and goes straight to backend/frontend.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(repoRoot, "Backend");
const frontendDir = path.join(repoRoot, "Frontend");
const composeFile = path.join(backendDir, "docker-compose-mongo.yml");
const isWin = process.platform === "win32";

const children = new Set();
function log(...args) {
	console.log(`[start-local ${new Date().toTimeString().slice(0, 8)}]`, ...args);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tryExec(cmd, args, opts = {}) {
	try {
		return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
	} catch {
		return null;
	}
}

/** Spawn a long-lived child (shell commands like `yarn start`), tracked for teardown. */
function spawnTracked(commandLine, cwd, envExtra = {}) {
	const child = spawn(commandLine, {
		shell: true,
		cwd,
		env: { ...process.env, ...envExtra },
		stdio: "inherit",
		windowsHide: false,
	});
	children.add(child);
	child.on("exit", () => children.delete(child));
	return child;
}

/** Run a command to completion (inheriting stdio). Resolves with its exit code. */
function run(commandLine, cwd = repoRoot) {
	return new Promise((resolve) => {
		const child = spawn(commandLine, { shell: true, cwd, stdio: "inherit" });
		child.on("exit", (code) => resolve(code ?? 1));
		child.on("error", () => resolve(1));
	});
}

function killChildren() {
	for (const child of children) {
		try {
			if (isWin && child.pid) {
				tryExec("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
			} else {
				child.kill("SIGTERM");
			}
		} catch {}
	}
	children.clear();
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
	process.on(sig, () => {
		log(`received ${sig} — stopping backend/frontend…`);
		killChildren();
		process.exit(0);
	});
}

function probeHttp(url, timeoutMs = 3000) {
	return new Promise((resolve) => {
		const req = http.get(url, { timeout: timeoutMs }, (res) => {
			res.resume();
			resolve(res.statusCode === 200);
		});
		req.on("timeout", () => { req.destroy(); resolve(false); });
		req.on("error", () => resolve(false));
	});
}

async function waitFor(label, okFn, timeoutMs, intervalMs = 5000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await okFn()) { log(`${label} ready`); return true; }
		await sleep(intervalMs);
	}
	log(`WARNING: ${label} did not become ready within ${Math.round(timeoutMs / 1000)}s`);
	return false;
}

function loadDotEnv(file) {
	const out = {};
	if (!fs.existsSync(file)) return out;
	for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
		const m = rawLine.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (m) out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
	}
	return out;
}

// ---------- 1. Docker daemon ----------
async function ensureDocker() {
	const ok = () => tryExec("docker", ["info", "--format", "{{.ServerVersion}}"]) !== null;
	if (ok()) { log("Docker daemon already running"); return true; }
	log("Docker daemon not running — launching Docker Desktop…");
	const candidates = isWin
		? [path.join(process.env.ProgramFiles || "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe")]
		: [];
	const exe = candidates.find((p) => fs.existsSync(p));
	if (exe) {
		const child = spawn(exe, [], { detached: true, stdio: "ignore" });
		child.unref();
	} else {
		log("WARNING: Docker Desktop executable not found; start Docker manually and re-run.");
	}
	return waitFor("Docker daemon", async () => ok(), 240_000, 5000);
}

// ---------- 2+3. Compose up (Mongo + init + seed), wait for seed ----------
const reuseMongo =
	process.argv.includes("--reuse-mongo") || process.env.START_LOCAL_REUSE_MONGO === "1";

async function composeUpAndSeed() {
	if (reuseMongo) {
		const running = tryExec("docker", ["ps", "--filter", "name=backend-mongodb-1", "--filter", "status=running", "-q"]);
		if (running?.trim()) {
			log("reuse-mongo: backend-mongodb-1 already running — skipping compose up + seed");
			return true;
		}
		log("reuse-mongo: mongodb container not running — falling back to compose up + seed");
	}
	log("docker compose up (mongodb + mongo-init + mongo-seed)…");
	const code = await run(`docker compose -f "${composeFile}" up -d --build`);
	if (code !== 0) { log("ERROR: docker compose up failed"); return false; }

	const idOut = tryExec("docker", ["compose", "-f", composeFile, "ps", "-q", "mongo-seed"]);
	const containerId = idOut?.trim();
	if (!containerId) { log("WARNING: mongo-seed container not found; continuing"); return true; }

	log("waiting for mongo-seed to finish (live LTA fetch + load)…");
	const deadline = Date.now() + 12 * 60_000;
	let state = "";
	while (Date.now() < deadline) {
		state = tryExec("docker", ["inspect", "-f", "{{.State.Status}} {{.State.ExitCode}}", containerId])?.trim() ?? "";
		if (state.startsWith("exited")) break;
		await sleep(5000);
	}
	await run(`docker compose -f "${composeFile}" logs mongo-seed --tail 15`);
	if (state === "exited 0") {
		log("seed completed successfully");
		return true;
	}
	// Seed aborts before any writes on fetch/gate failure, so previously
	// seeded data (if any) is intact — warn and continue with the stack.
	log(`WARNING: mongo-seed ended with "${state || "timeout"}" — continuing with existing DB contents (see logs above)`);
	return true;
}

// ---------- 4. Android emulator ----------
function findAdb() {
	const fromPath = tryExec("adb", ["version"]);
	if (fromPath) return "adb";
	const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(os.homedir(), "AppData", "Local", "Android", "Sdk");
	const candidate = path.join(sdk, "platform-tools", isWin ? "adb.exe" : "adb");
	return fs.existsSync(candidate) ? candidate : "adb";
}
function findEmulatorExe() {
	const which = tryExec(isWin ? "where" : "which", ["emulator"]);
	if (which?.trim()) return which.trim().split(/\r?\n/)[0];
	const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(os.homedir(), "AppData", "Local", "Android", "Sdk");
	const candidate = path.join(sdk, "emulator", isWin ? "emulator.exe" : "emulator");
	return fs.existsSync(candidate) ? candidate : null;
}
async function ensureEmulator(adb) {
	if (process.env.START_LOCAL_SKIP_EMULATOR === "1") { log("skipping emulator (START_LOCAL_SKIP_EMULATOR=1)"); return false; }
	const devices = () => tryExec(adb, ["devices"]) ?? "";
	if (/emulator-\d+\s+device/.test(devices())) { log("Android emulator already connected"); return true; }
	const emuExe = findEmulatorExe();
	if (!emuExe) { log("WARNING: emulator not found (SDK emulator dir); skipping — connect a device or install an AVD"); return false; }
	let avd = process.env.START_LOCAL_AVD;
	if (!avd) {
		const list = tryExec(emuExe, ["-list-avds"]) ?? "";
		avd = list.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
	}
	if (!avd) { log("WARNING: no AVDs found; skipping emulator"); return false; }
	log(`launching emulator AVD "${avd}"…`);
	const child = spawn(emuExe, ["-avd", avd], { detached: true, stdio: "ignore" });
	child.unref();
	return waitFor("emulator boot", async () => {
		if (!/emulator-\d+\s+device/.test(devices())) return false;
		const boot = tryExec(adb, ["shell", "getprop", "sys.boot_completed"]);
		return boot?.trim() === "1";
	}, 300_000, 5000);
}

// ---------- 5+6. Backend ----------
async function ensureBackend() {
	if (await probeHttp("http://127.0.0.1:8080/")) { log("backend already responding on :8080 — reusing"); return true; }
	const envFile = loadDotEnv(path.join(backendDir, ".env"));
	const env = { ...process.env, ...envFile };
	if (!env.NODE_ENV) env.NODE_ENV = "development";
	log("starting backend (yarn start in Backend/)…");
	spawnTracked("yarn start", backendDir, env);
	return waitFor("backend :8080", () => probeHttp("http://127.0.0.1:8080/"), 180_000, 5000);
}

// ---------- 7. Frontend ----------
async function ensureFrontend(adb) {
	tryExec(adb, ["reverse", "tcp:8080", "tcp:8080"]);
	tryExec(adb, ["reverse", "tcp:8081", "tcp:8081"]);
	if (await probeHttp("http://127.0.0.1:8081/")) { log("Metro already responding on :8081 — reusing"); return true; }
	log("starting frontend (yarn start in Frontend/, Expo dev-client)…");
	spawnTracked("yarn start", frontendDir);
	return waitFor("Metro :8081", () => probeHttp("http://127.0.0.1:8081/"), 240_000, 5000);
}

async function main() {
	log("stack order: Docker → Mongo (seed on startup) → backend :8080 → emulator → Expo :8081");
	if (!(await ensureDocker())) { log("ERROR: Docker unavailable — aborting"); process.exit(1); }
	await composeUpAndSeed();
	const adb = findAdb();
	const emulatorReady = await ensureEmulator(adb);
	if (emulatorReady) {
		tryExec(adb, ["reverse", "tcp:8080", "tcp:8080"]);
		tryExec(adb, ["reverse", "tcp:8081", "tcp:8081"]);
	}
	if (!(await ensureBackend())) { log("ERROR: backend failed to start — aborting (see logs above)"); killChildren(); process.exit(1); }
	await ensureFrontend(adb);
	log("all services up — backend http://localhost:8080 · Metro http://localhost:8081 · seeded DB via mongo-seed");
	log("Ctrl+C stops backend + frontend. Containers/emulator keep running (stop: docker compose -f Backend/docker-compose-mongo.yml down).");
	// Supervise until interrupted.
	setInterval(() => {}, 1 << 30);
}

main().catch((err) => {
	console.error("[start-local] fatal:", err);
	killChildren();
	process.exit(1);
});
