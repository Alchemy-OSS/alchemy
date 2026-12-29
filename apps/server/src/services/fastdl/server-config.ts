import { createLogger, errorMessage } from "../../lib/logger";
import type { TunnelHub } from "../../tunnel/hub";
import { RpcError } from "../../tunnel/rpc";
import {
	ownDownloadUrl,
	withFastDlBlock,
	withoutFastDlBlock,
} from "./config-block";

const log = createLogger("fastdl");

type Hub = Pick<TunnelHub, "call">;

/** The server.cfg; null when there is none. Its text is never logged: it holds the RCON password. */
async function readConfig(
	hub: Hub,
	serverId: string,
	path: string
): Promise<string | null> {
	try {
		return (await hub.call(serverId, "fs.readText", { path })).content;
	} catch (error) {
		if (error instanceof RpcError && error.code === "not_found") {
			return null;
		}
		throw error;
	}
}

/** Tell a running game now; a stopped one reads server.cfg when it starts. */
async function setNow(hub: Hub, serverId: string, url: string): Promise<void> {
	try {
		await hub.call(serverId, "console.command", {
			command: `sv_downloadurl "${url}"`,
		});
	} catch (error) {
		log.debug("sv_downloadurl not set in the running game", {
			error: errorMessage(error),
			serverId,
		});
	}
}

/** Put the FastDL lines in `path`, only when they are not there as they should be. */
export async function setDownloadUrl(
	hub: Hub,
	serverId: string,
	path: string,
	url: string
): Promise<void> {
	const text = (await readConfig(hub, serverId, path)) ?? "";
	const next = withFastDlBlock(text, url);
	if (next === text) {
		return;
	}
	await hub.call(serverId, "fs.writeText", { content: next, path });
	await setNow(hub, serverId, url);
}

/** Take the FastDL lines out again; the owner's own address counts from then on. */
export async function clearDownloadUrl(
	hub: Hub,
	serverId: string,
	path: string
): Promise<void> {
	const text = await readConfig(hub, serverId, path);
	const next = text === null ? null : withoutFastDlBlock(text);
	if (next !== null && next !== text) {
		await hub.call(serverId, "fs.writeText", { content: next, path });
	}
	await setNow(hub, serverId, ownDownloadUrl(next ?? ""));
}
