import { join } from "node:path";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";

import { type AgentConfigShape, tunnelUrl } from "../config";
import {
	createLogger,
	registerSecret,
	setLogIdentity,
	setLogLevel,
} from "../log";
import { NodeHost, type NodeHostOptions } from "./node-host";
import { NodeTunnel } from "./node-tunnel";
import { EgressMeter } from "./usage";
import { WorkloadRunner, type WorkloadRunnerOptions } from "./workload-runner";

const log = createLogger("node");

/** Root-only tmpfs directory of the env files (gone at every reboot). */
export const NODE_ENV_DIR = "/run/alchemy-node";
/** The workload's data, under the agent's data dir (`AGENT_DATA_DIR`). */
export const NODE_WORKLOAD_DATA_SUBDIR = "workload";
/** The HTTPS front's storage under the data dir, and its config under the state dir. */
export const NODE_HTTPS_SUBDIR = "https";

export interface NodeAgent {
	/** Close the tunnel and stop the loops; the workload keeps running. */
	shutdown: () => Promise<void>;
	readonly tunnel: NodeTunnel;
	readonly workload: WorkloadRunner;
}

export interface NodeAgentSeams {
	host?: Partial<NodeHostOptions>;
	probe?: WorkloadRunnerOptions["probe"];
	tlsProbe?: WorkloadRunnerOptions["tlsProbe"];
}

/**
 * The agent of a Ryu node (`AGENT_ROLE=node`): no game, no files, no
 * backups. It applies the caps of the last workload at once, dials the
 * control plane, runs the workload it is sent (./workload-runner.ts) and
 * reports its state and usage. Its token and every workload env value
 * are registered as secrets, so no log line carries them.
 */
export async function startNodeAgent(
	config: AgentConfigShape,
	seams: NodeAgentSeams = {}
): Promise<NodeAgent> {
	setLogLevel(config.logLevel);
	setLogIdentity({ nodeId: config.serverId, serverId: config.serverId });
	registerSecret(config.token);
	const host = new NodeHost({
		envDir: NODE_ENV_DIR,
		httpsConfigDir: join(config.stateDir, NODE_HTTPS_SUBDIR),
		httpsDataDir: join(config.dataDir, NODE_HTTPS_SUBDIR),
		workloadDataDir: join(config.dataDir, NODE_WORKLOAD_DATA_SUBDIR),
		...seams.host,
	});
	let tunnel: NodeTunnel | null = null;
	const workload = new WorkloadRunner({
		host,
		meter: new EgressMeter({ file: join(config.stateDir, "node-egress.json") }),
		onStatus: (status) => {
			tunnel?.send(status);
		},
		probe: seams.probe,
		stateFile: join(config.stateDir, "node-workload.json"),
		tlsProbe: seams.tlsProbe,
	});
	tunnel = new NodeTunnel({
		agentVersion: config.agentVersion,
		onMessage: (message) => {
			if (message.type === "node.workload") {
				workload
					.apply(message.workload)
					.catch((error) => log.error("workload not applied", error));
			}
		},
		serverId: config.serverId,
		token: config.token,
		url: tunnelUrl(config.controlPlaneUrl, AGENT_CONNECT_PATH),
	});
	await workload.start();
	tunnel.start();
	log.info("node agent started", {
		nodeId: config.serverId,
		version: config.agentVersion,
	});
	const activeTunnel = tunnel;
	return {
		shutdown: () => {
			workload.stop();
			activeTunnel.stop();
			return Promise.resolve();
		},
		tunnel: activeTunnel,
		workload,
	};
}
