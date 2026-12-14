"use client";

import "../index.css";

import { versionLabel } from "@alchemy/shared/tracing";
import { useCallback, useEffect, useMemo, useState } from "react";

import { SERVER_URL } from "@/lib/api-request";
import { BRAND } from "@/lib/branding";
import { BUILD_ID, reloadOnceForChunkError } from "@/lib/build-version";
import { errorIdOf, reportClientError, reportText } from "@/lib/error-report";

/**
 * Root-layout error boundary (v5 H9). Renders its own document, so it
 * carries the pure-black theme inline instead of relying on the layout.
 */
export default function GlobalError({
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
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		reportClientError({
			error,
			errorId,
			kind: "boundary",
			serverUrl: SERVER_URL,
		});
	}, [error, errorId]);
	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(reportText({ errorId }));
			setCopied(true);
		} catch {
			setCopied(false);
		}
	}, [errorId]);
	return (
		<html className="dark" lang="en">
			<body
				style={{
					alignItems: "center",
					background: "#000",
					color: "#ededed",
					display: "flex",
					flexDirection: "column",
					fontFamily: "system-ui, sans-serif",
					gap: 16,
					justifyContent: "center",
					margin: 0,
					minHeight: "100vh",
					padding: 16,
					textAlign: "center",
				}}
			>
				<title>{`Something went wrong · ${BRAND.shortName}`}</title>
				<h1 style={{ fontSize: 28, fontWeight: 600, margin: 0 }}>
					Something went wrong
				</h1>
				<p style={{ color: "#a1a1a1", margin: 0 }}>
					The page failed to load. Try again in a moment.
				</p>
				<p style={{ color: "#a1a1a1", fontSize: 12, margin: 0 }}>
					Error id {errorId} · Version {versionLabel(BUILD_ID)}{" "}
					<button
						onClick={copy}
						style={{
							background: "transparent",
							border: "1px solid #333",
							borderRadius: 14,
							color: "#ededed",
							cursor: "pointer",
							fontSize: 12,
							padding: "2px 10px",
						}}
						type="button"
					>
						{copied ? "Copied" : "Copy"}
					</button>
				</p>
				<button
					onClick={retry}
					style={{
						background: "#ededed",
						border: 0,
						borderRadius: 14,
						color: "#000",
						cursor: "pointer",
						fontSize: 14,
						fontWeight: 500,
						padding: "8px 16px",
					}}
					type="button"
				>
					Try again
				</button>
			</body>
		</html>
	);
}
