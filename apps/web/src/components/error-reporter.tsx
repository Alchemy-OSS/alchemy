"use client";

import { newErrorId } from "@alchemy/shared/tracing";
import { useEffect } from "react";

import { SERVER_URL } from "@/lib/api-request";
import { isChunkLoadError } from "@/lib/build-version";
import { reportClientError } from "@/lib/error-report";
import { installToastTrace } from "@/lib/toast-trace";

function isIgnorable(error: unknown): boolean {
	return (
		isChunkLoadError(error) ||
		(error instanceof Error && error.name === "AbortError")
	);
}

/**
 * Sends script errors and unhandled rejections to the API (which logs them
 * with the build and the signed-in user id), and puts the error id on API
 * failure toasts. Renders nothing.
 */
export function ErrorReporter() {
	useEffect(() => {
		installToastTrace();
		const onError = (event: ErrorEvent) => {
			if (isIgnorable(event.error)) {
				return;
			}
			reportClientError({
				error: event.error,
				errorId: newErrorId(),
				kind: "error",
				message: event.message,
				serverUrl: SERVER_URL,
			});
		};
		const onRejection = (event: PromiseRejectionEvent) => {
			if (isIgnorable(event.reason)) {
				return;
			}
			reportClientError({
				error: event.reason,
				errorId: newErrorId(),
				kind: "unhandledrejection",
				serverUrl: SERVER_URL,
			});
		};
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onRejection);
		return () => {
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onRejection);
		};
	}, []);
	return null;
}
