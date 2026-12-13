// Prisma is the only live ORM and connects lazily on first query (see
// classes/PrismaSingleton.ts), so there is no database connection to gate
// boot on. The Mongoose connection that used to run here was removed with
// G10: no connection string is read or logged by this module. The export is
// kept so the existing `connectDB` import in server.ts stays stable.
export const connectDB = async (): Promise<void> => {
	return;
};
