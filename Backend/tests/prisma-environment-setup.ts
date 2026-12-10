const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { exec } = require("child_process");

function runCommand(command: string): Promise<void> {
	return new Promise((resolve, reject) => {
		exec(command, { timeout: 180000 }, (error: any, stdout: any, stderr: any) => {
			if (stdout) console.log(stdout);
			if (error) {
				console.error(`Error executing command: ${command}`);
				console.error(stderr);
				return reject(error);
			}
			resolve();
		});
	});
}

// Jest globalSetup: runs once in the main process before workers spawn.
// Workers inherit process.env (incl. DATABASE_URL set here); the in-memory
// replica set + setup client are stashed on globalThis for teardown, which
// Jest never passes globalSetup's return value to.
export default async () => {
	const mongod = await MongoMemoryReplSet.create({
		replSet: { count: 1 },
	});
	await mongod.waitUntilRunning();

	const url = new URL(await mongod.getUri());
	url.pathname = "/yasgba_test";
	process.env.DATABASE_URL = url.toString();

	// Generate before requiring @prisma/client (a fresh checkout has no client).
	await runCommand("npx prisma generate --schema=./prisma");
	await runCommand("npx prisma db push --schema=./prisma");

	const { PrismaClient } = require("@prisma/client");
	const prisma = new PrismaClient();
	await prisma.$connect();

	(globalThis as any).__TEST_PRISMA__ = prisma;
	(globalThis as any).__TEST_MONGO_REPLSET__ = mongod;

	console.log("Prisma test environment ready:", process.env.DATABASE_URL);
};
