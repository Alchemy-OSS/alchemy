import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { validateNewVariables } from "@alchemy/db/variables";
import {
	type CustomImageDto,
	type CustomImageFields,
	customImageDto,
	type SetCustomImageInput,
} from "@alchemy/shared/custom-image";
import { getGame } from "@alchemy/shared/games";
import { isCustomGameId } from "@alchemy/shared/games-custom";

import { assertNotAdopted } from "../lib/adopted";
import { applyRuntimeConfig } from "../lib/apply-config";
import { agentOutdated, badRequest, conflict, notFound } from "../lib/errors";
import { assertRestartAllowed, startsSwitchFor } from "../lib/starts-paused";
import type { AppDeps } from "../types";
import { ImageRegistryReader } from "./image-registry";

/**
 * The container image of a bring-your-own game (`@alchemy/shared/custom-image`).
 * What a customer types is resolved once, when it is saved: the server keeps
 * the digest, so a tag that is moved later never changes what runs.
 */

/** Folder every container has in memory; an image may declare it a volume. */
const TEMP_FOLDER = "/tmp";
const SHOWN_PATH_CHARS = 80;
/** What an agent must be able to do to run one. */
const AGENT_FEATURE = "custom-image";

const defaultReader = new ImageRegistryReader();

/** 409 while the operator's switch is off. */
export function assertCustomImagesOn(config: AppDeps["config"]): void {
	if (config.customImages !== true) {
		throw conflict(
			"Custom server images are not available here",
			"custom_images_disabled"
		);
	}
}

const mayRunImage = (
	server: Pick<GameServerDoc, "adopted" | "gameId" | "trial">
): boolean =>
	isCustomGameId(server.gameId) &&
	!isAdopted(server) &&
	server.trial?.active !== true;

/** The setting as the panel shows it. */
export function customImageOf(
	config: AppDeps["config"],
	server: GameServerDoc
): CustomImageDto {
	return customImageDto(
		server.customImage,
		config.customImages === true && mayRunImage(server)
	);
}

/** Look the image up and make what is stored of it. */
export async function resolvedCustomImage(
	deps: Pick<AppDeps, "imageRegistry">,
	input: SetCustomImageInput
): Promise<CustomImageFields> {
	const reader = deps.imageRegistry ?? defaultReader;
	const { volumes, ...found } = await reader.resolve(input.image);
	// The agent refuses such an image: its files would be lost.
	const other = volumes.find(
		(path) => path !== input.dataPath && path !== TEMP_FOLDER
	);
	if (other !== undefined) {
		throw badRequest(
			`This image keeps files in ${other.slice(0, SHOWN_PATH_CHARS)}. Use that folder as the data folder. An image with more than one such folder cannot be used`
		);
	}
	return {
		...found,
		command: input.command ?? "",
		dataPath: input.dataPath,
		env: input.env ?? {},
		resolvedAt: new Date(),
		user: input.user,
	};
}

/** Refused before anything is saved: the running game could not restart. */
function assertCanRestart(deps: AppDeps, server: GameServerDoc): void {
	if (deps.hub.isConnected(server._id.toString())) {
		assertRestartAllowed(
			startsSwitchFor(deps.config, server),
			server.powerState
		);
	}
}

/** Whether `server` may get an image now; throws why not. */
export function assertCanSetImage(deps: AppDeps, server: GameServerDoc): void {
	assertCustomImagesOn(deps.config);
	assertNotAdopted(server, "run a custom image");
	if (!mayRunImage(server)) {
		throw conflict(
			"Only a paid bring-your-own game can run a custom image",
			"custom_image_unsupported"
		);
	}
	const serverId = server._id.toString();
	if (
		deps.hub.isConnected(serverId) &&
		!deps.hub.featuresOf(serverId).includes(AGENT_FEATURE)
	) {
		throw agentOutdated(AGENT_FEATURE);
	}
	assertCanRestart(deps, server);
}

async function save(
	deps: AppDeps,
	server: GameServerDoc,
	customImage: CustomImageFields | null
): Promise<CustomImageDto> {
	const updated = await deps.store.update(server._id.toString(), {
		$set: { customImage },
	});
	if (!updated) {
		throw notFound("Server not found");
	}
	await applyRuntimeConfig(deps, updated);
	return customImageOf(deps.config, updated);
}

/** Resolve the image, store it and hand it to a connected agent. */
export async function setCustomImage(
	deps: AppDeps,
	server: GameServerDoc,
	input: SetCustomImageInput
): Promise<CustomImageDto> {
	return await save(deps, server, await resolvedCustomImage(deps, input));
}

/**
 * Back to the Steam runner. Allowed while the switch is off: it is the way
 * out. The runner needs its app id and start command first.
 */
export async function removeCustomImage(
	deps: AppDeps,
	server: GameServerDoc
): Promise<CustomImageDto> {
	const game = getGame(server.gameId);
	if (!(game && server.customImage)) {
		return customImageOf(deps.config, server);
	}
	const issues = validateNewVariables(
		game,
		Object.fromEntries(server.variables)
	);
	if (issues.length > 0) {
		throw conflict(
			"Set the Steam app id and the start command under Startup first, then remove the image",
			"startup_values_missing"
		);
	}
	assertCanRestart(deps, server);
	return await save(deps, server, null);
}
