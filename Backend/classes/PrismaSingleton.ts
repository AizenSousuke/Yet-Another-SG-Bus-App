import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
	prisma?: PrismaClient;
};

// Single shared PrismaClient (Prisma docs: use one instance app-wide).
// Cached on globalThis outside production so dev hot-reloads / Jest module
// reloads reuse the same client instead of exhausting connections.
export const prisma =
	globalForPrisma.prisma ??
	new PrismaClient({
		log:
			process.env.NODE_ENV === "production"
				? ["error"]
				: ["error", "warn"],
	});

if (process.env.NODE_ENV !== "production") {
	globalForPrisma.prisma = prisma;
}

export async function disconnectPrisma(): Promise<void> {
	await prisma.$disconnect();
	if (globalForPrisma.prisma === prisma) {
		delete globalForPrisma.prisma;
	}
}

export default prisma;
