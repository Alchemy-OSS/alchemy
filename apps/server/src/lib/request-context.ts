import { AsyncLocalStorage } from "node:async_hooks";

/** What every log line of one API request carries. */
export interface RequestContext {
	requestId: string;
	/** Set once the request is known to belong to a signed-in user. */
	userId?: string;
}

const store = new AsyncLocalStorage<RequestContext>();

/** Run `fn` with `context` as the request context of everything it awaits. */
export function runWithRequestContext<T>(
	context: RequestContext,
	fn: () => T
): T {
	return store.run(context, fn);
}

/** The context of the request being handled, if any. */
export function currentRequestContext(): RequestContext | undefined {
	return store.getStore();
}

/** The id of the request being handled (`x-request-id`), if any. */
export function currentRequestId(): string | undefined {
	return store.getStore()?.requestId;
}

/** Record who the current request belongs to (id only, never an email). */
export function setRequestUser(userId: string | undefined): void {
	const context = store.getStore();
	if (context && userId) {
		context.userId = userId;
	}
}

/** Fields the logger adds to every line written during a request. */
export function traceFields(): { requestId?: string; userId?: string } {
	const context = store.getStore();
	if (!context) {
		return {};
	}
	return {
		requestId: context.requestId,
		...(context.userId ? { userId: context.userId } : {}),
	};
}
