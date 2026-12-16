"use client";

import "../index.css";

import { versionLabel } from "@alchemy/shared/tracing";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useState,
} from "react";

import { SERVER_URL } from "@/lib/api-request";
import { BRAND } from "@/lib/branding";
import { BUILD_ID, reloadOnceForChunkError } from "@/lib/build-version";
import { errorIdOf, reportClientError, reportText } from "@/lib/error-report";
import { readThemeIsDark } from "@/lib/stored-theme";

/**
 * Root-layout error boundary (v5 H9). Renders its own document without the
 * theme provider, so it reads the picked theme itself; the colours are the
 * site's own tokens.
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
	const [dark, setDark] = useState(false);
	useLayoutEffect(() => {
		setDark(readThemeIsDark());
	}, []);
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
		<html className={dark ? "dark" : undefined} lang="en">
			<body
				style={{
					alignItems: "center",
					background: "var(--background)",
					color: "var(--foreground)",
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
				<p style={{ color: "var(--muted-foreground)", margin: 0 }}>
					The page failed to load. Try again in a moment.
				</p>
				<p
					style={{ color: "var(--muted-foreground)", fontSize: 12, margin: 0 }}
				>
					Error id {errorId} · Version {versionLabel(BUILD_ID)}{" "}
					<button
						onClick={copy}
						style={{
							background: "transparent",
							border: "1px solid var(--border)",
							borderRadius: 14,
							color: "var(--foreground)",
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
						background: "var(--primary)",
						border: 0,
						borderRadius: 14,
						color: "var(--primary-foreground)",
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
