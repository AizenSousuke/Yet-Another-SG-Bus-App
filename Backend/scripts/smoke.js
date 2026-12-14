#!/usr/bin/env node
/*
 * Backend smoke check (G13-lite) — plain Node 18+, no dependencies.
 *
 * Usage:
 *   node Backend/scripts/smoke.js
 *   SMOKE_BASE_URL=http://127.0.0.1:8080 node Backend/scripts/smoke.js
 *
 * Expects a running backend. The validation/auth checks below intentionally
 * need no database: the search route rejects a missing `term` before touching
 * Prisma, and the auth middleware rejects a missing token before any DB lookup.
 * Exits 1 if any check fails.
 */
"use strict";

const BASE_URL = (process.env.SMOKE_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");

function fetchSignal() {
	if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
		return AbortSignal.timeout(5000);
	}
	return undefined;
}

async function get(path) {
	const res = await fetch(`${BASE_URL}${path}`, { signal: fetchSignal() });
	const body = await res.text();
	return { status: res.status, body };
}

// Each check: expected HTTP status(es) and, optionally, a body substring.
const checks = [
	{
		name: "GET / responds 200 with server banner",
		run: () => get("/"),
		expectStatus: [200],
		expectBodyIncludes: "Server is on port",
	},
	{
		name: "GET /api/auth/test responds 200",
		run: () => get("/api/auth/test"),
		expectStatus: [200],
	},
	{
		// No `term` param: route validation replies before any DB access.
		// NOTE (verified 2026-12-10): the current route returns 422; 400 is the
		// target once G4 validation lands, so accept either validation code.
		name: "GET /api/busstops/search without term is rejected (400/422)",
		run: () => get("/api/busstops/search"),
		expectStatus: [400, 422],
	},
	{
		// No x-auth-token header: auth middleware replies 401 before any DB access.
		name: "GET /api/me/settings without token responds 401",
		run: () => get("/api/me/settings"),
		expectStatus: [401],
	},
];

async function main() {
	if (typeof fetch !== "function") {
		console.error("FAIL prerequisite: global fetch unavailable — run with Node 18+.");
		process.exit(1);
	}

	console.log(`Smoke-checking ${BASE_URL} ...`);
	let failures = 0;

	for (const check of checks) {
		try {
			const { status, body } = await check.run();
			const statusOk = check.expectStatus.includes(status);
			const bodyOk = !check.expectBodyIncludes || body.includes(check.expectBodyIncludes);
			if (statusOk && bodyOk) {
				console.log(`PASS ${check.name} (HTTP ${status})`);
			} else {
				failures += 1;
				const expected = check.expectBodyIncludes
					? `HTTP ${check.expectStatus.join("/")} containing "${check.expectBodyIncludes}"`
					: `HTTP ${check.expectStatus.join("/")}`;
				console.log(`FAIL ${check.name} (expected ${expected}, got HTTP ${status})`);
			}
		} catch (error) {
			failures += 1;
			console.log(`FAIL ${check.name} (request error: ${error.message})`);
		}
	}

	if (failures > 0) {
		console.error(`Smoke check FAILED: ${failures}/${checks.length} check(s) failed.`);
		process.exit(1);
	}
	console.log(`Smoke check passed: ${checks.length}/${checks.length} checks OK.`);
}

main();
