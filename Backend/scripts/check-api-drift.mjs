// API drift check (CI entrypoint: `node Backend/scripts/check-api-drift.mjs`).
// Regenerates the OpenAPI document in memory and exits 1 if the committed
// Backend/openapi.yaml differs; also regenerates the Frontend RN types from
// the committed YAML (temp output, deleted afterwards) and exits 1 if
// Frontend/app/api/generated/types.ts is stale. Line endings are normalised
// before comparing so Windows autocrlf checkouts do not false-positive.
// If the Frontend openapi-typescript CLI is not installed, the types check
// is skipped with a warning (the YAML check still runs).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOpenApiYaml } from "./generate-openapi.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.join(scriptDir, "..");
const repoRoot = path.join(backendDir, "..");
const openapiPath = path.join(backendDir, "openapi.yaml");
const frontendDir = path.join(repoRoot, "Frontend");
const typesPath = path.join(frontendDir, "app", "api", "generated", "types.ts");
const typesCli = path.join(frontendDir, "node_modules", "openapi-typescript", "bin", "cli.js");

const normalize = (text) => text.replace(/\r\n/g, "\n");
const readIfExists = (p) => (fs.existsSync(p) ? normalize(fs.readFileSync(p, "utf8")) : null);

let failed = false;

// 1. Backend/openapi.yaml freshness
const expectedYaml = normalize(buildOpenApiYaml());
const committedYaml = readIfExists(openapiPath);
if (committedYaml === null) {
	console.error(`DRIFT: ${openapiPath} is missing. Run: node Backend/scripts/generate-openapi.mjs`);
	failed = true;
} else if (committedYaml !== expectedYaml) {
	console.error(
		"DRIFT: Backend/openapi.yaml is stale. Regenerate with `node Backend/scripts/generate-openapi.mjs` and commit the result."
	);
	failed = true;
} else {
	console.log("OK: Backend/openapi.yaml is up to date.");
}

// 2. Frontend generated types freshness (only when generateable)
if (fs.existsSync(typesCli) && committedYaml !== null) {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yasgba-api-drift-"));
	try {
		const tmpTypes = path.join(tmpDir, "types.ts");
		execFileSync(process.execPath, [typesCli, openapiPath, "-o", tmpTypes], { stdio: "inherit" });
		const regenerated = normalize(fs.readFileSync(tmpTypes, "utf8"));
		const committedTypes = readIfExists(typesPath);
		if (committedTypes !== regenerated) {
			console.error(
				"DRIFT: Frontend/app/api/generated/types.ts is stale. Regenerate with `yarn generate:api` in Frontend/ and commit the result."
			);
			failed = true;
		} else {
			console.log("OK: Frontend/app/api/generated/types.ts is up to date.");
		}
	} catch (error) {
		console.error("DRIFT: failed to regenerate Frontend types for comparison:", error?.message ?? error);
		failed = true;
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
} else {
	console.warn(
		`Skipping Frontend types drift check: openapi-typescript CLI not found at ${typesCli} (install Frontend deps to enable).`
	);
}

process.exit(failed ? 1 : 0);
