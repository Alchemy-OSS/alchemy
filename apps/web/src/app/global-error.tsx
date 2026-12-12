"use client";

import "../index.css";

import { useEffect } from "react";

import { BRAND } from "@/lib/branding";
import { reloadOnceForChunkError } from "@/lib/build-version";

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
