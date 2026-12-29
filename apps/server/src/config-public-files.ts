import { envText } from "./config-values";
import { parsePublicFilesS3Config } from "./services/public-files/config";
import type { PublicFilesS3Config } from "./services/public-files/s3";

const PREFIX = "PUBLIC_FILES_S3_";

/**
 * `PUBLIC_FILES_S3_*`: the bucket for customer files that players download
 * (FastDL, issue #81). Null when unset: a production API then has no place
 * for them, any other keeps them in `LOCAL_DATA_ROOT`.
 */
export function parsePublicFiles(
	env: Record<string, unknown>
): PublicFilesS3Config | null {
	return parsePublicFilesS3Config(
		Object.fromEntries(
			Object.entries(env)
				.filter(([name]) => name.startsWith(PREFIX))
				.map(([name, value]) => [name, envText(value) ?? undefined])
		)
	);
}
