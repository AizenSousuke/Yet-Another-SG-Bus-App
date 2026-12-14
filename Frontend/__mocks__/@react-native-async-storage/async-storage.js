// Plain async functions (not jest.fn): Jest clears mock implementations
// between tests, which made redux-persist's timed writes call a cleared
// setItem returning undefined and crash workers on `.catch`.
const mockAsyncStorage = {
	getItem: async () => JSON.stringify({}),
	setItem: async () => null,
	removeItem: async () => null,
	clear: async () => null,
};

export default mockAsyncStorage;
