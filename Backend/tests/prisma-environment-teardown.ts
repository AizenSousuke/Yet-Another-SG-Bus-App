// Jest globalTeardown: runs in the main process after all suites/workers
// finish. globalSetup's return value is never passed here by Jest, so the
// setup client and in-memory replica set are read from globalThis instead.
module.exports = async () => {
	const prisma = (globalThis as any).__TEST_PRISMA__;
	const mongod = (globalThis as any).__TEST_MONGO_REPLSET__;
	try {
		if (prisma) await prisma.$disconnect();
	} finally {
		if (mongod) await mongod.stop();
		delete (globalThis as any).__TEST_PRISMA__;
		delete (globalThis as any).__TEST_MONGO_REPLSET__;
	}
};
