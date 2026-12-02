import type { DatabaseEngineId } from "@alchemy/shared/databases";

/**
 * Engine images. An engine only starts when its image is pinned by digest
 * (`repo@sha256:...`), like game images, so a moved tag can never change
 * what runs. The tags below are the versions wanted; the digests are not
 * known here and must be resolved by the same script that pins game images.
 */
export const DATABASE_IMAGES: Record<DatabaseEngineId, string> = {
	// TODO(orchestrator): digest
	mysql: "mariadb:11.4",
	// TODO(orchestrator): digest
	postgres: "postgres:17",
	// TODO(orchestrator): digest
	redis: "redis:8",
};
