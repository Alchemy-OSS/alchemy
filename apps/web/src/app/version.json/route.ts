import { BUILD_ID } from "@/lib/build-version";

/**
 * The build id this server runs. Open tabs poll it to notice a deploy
 * (see components/build-watcher.tsx), so it must never be cached.
 */
export const dynamic = "force-dynamic";

export function GET() {
	return Response.json(
		{ version: BUILD_ID },
		{
			headers: {
				"Cache-Control": "no-store, max-age=0",
				"X-Robots-Tag": "noindex",
			},
		}
	);
}
