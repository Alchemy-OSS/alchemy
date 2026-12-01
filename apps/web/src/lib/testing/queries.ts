import {
	type QueryClient,
	type QueryKey,
	QueryObserver,
} from "@tanstack/react-query";

/**
 * A view that reads `queryKey` mounts (as a tab or a panel does), waits until
 * its data is there and nothing is loading, then unmounts.
 */
export async function visit(
	client: QueryClient,
	queryKey: QueryKey,
	queryFn: () => Promise<unknown>,
	staleTime?: number
): Promise<void> {
	const observer = new QueryObserver(client, {
		queryFn,
		queryKey,
		...(staleTime === undefined ? {} : { staleTime }),
	});
	let unsubscribe: () => void = () => undefined;
	await new Promise<void>((resolve) => {
		const settle = (result: { isFetching: boolean; isSuccess: boolean }) => {
			if (result.isSuccess && !result.isFetching) {
				resolve();
			}
		};
		unsubscribe = observer.subscribe(settle);
		settle(observer.getCurrentResult());
	});
	unsubscribe();
}

/** A fetcher that counts its calls. */
export function counted(): { calls: () => number; fn: () => Promise<unknown> } {
	let calls = 0;
	return {
		calls: () => calls,
		fn: () => {
			calls += 1;
			return Promise.resolve({ calls });
		},
	};
}
