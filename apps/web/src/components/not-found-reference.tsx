"use client";

import { newErrorId } from "@alchemy/shared/tracing";
import { useEffect, useState } from "react";

import { SERVER_URL } from "@/lib/api-request";
import { reportClientError } from "@/lib/error-report";

import { ErrorReference } from "./error-reference";

/** The 404 page's error id: made in the browser, reported once. */
export function NotFoundReference() {
	const [errorId, setErrorId] = useState<string | null>(null);
	useEffect(() => {
		const id = newErrorId();
		setErrorId(id);
		reportClientError({
			errorId: id,
			kind: "not_found",
			message: "Page not found",
			serverUrl: SERVER_URL,
		});
	}, []);
	return errorId ? <ErrorReference errorId={errorId} /> : null;
}
