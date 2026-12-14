"use client";

import { Button, buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import Link from "next/link";
import { useEffect, useMemo } from "react";

import { ErrorReference } from "@/components/error-reference";
import { SERVER_URL } from "@/lib/api-request";
import { reloadOnceForChunkError } from "@/lib/build-version";
import { errorIdOf, reportClientError } from "@/lib/error-report";
import { routes } from "@/lib/routes";

/** Route error boundary (v5 H9); the error id matches the server logs. */
export default function RouteError({
	error,
	retry,
}: {
	error: unknown;
	retry: () => void;
}) {
	// A page from an older build whose files are gone after a deploy.
	useEffect(() => {
		reloadOnceForChunkError(error);
	}, [error]);
	const errorId = useMemo(() => errorIdOf(error), [error]);
	useEffect(() => {
		reportClientError({
			error,
			errorId,
			kind: "boundary",
			serverUrl: SERVER_URL,
		});
	}, [error, errorId]);
	return (
		<div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
			<p className="text-muted-foreground text-sm">Error</p>
			<h1 className="font-semibold text-3xl tracking-[-0.04em]">
				Something went wrong
			</h1>
			<p className="text-muted-foreground">
				Try again. If it keeps happening, contact support and send the error id
				below.
			</p>
			<ErrorReference errorId={errorId} />
			<div className="mt-4 flex flex-wrap justify-center gap-2">
				<Button onClick={retry}>Try again</Button>
				<Link
					className={cn(buttonVariants({ variant: "outline" }))}
					href={routes.support}
				>
					Get help
				</Link>
			</div>
		</div>
	);
}
