import type {
	NodeSidecarFields,
	NodeWorkloadFields,
} from "@alchemy/db/models/node.model";
import type {
	NodeAgentWorkload,
	NodeEnv,
	NodeLimits,
	NodePort,
	NodeWorkload,
} from "@alchemy/shared/nodes";

import { type PlatformSecret, SecretBox } from "../lib/secret-box";
import { nodeNotAllowed } from "./node-provider";

/**
 * A Ryu node's workload at rest and on its way to the node. The env of
 * the main container and of every sidecar is sealed as one value with the
 * platform secret box (purpose `node-workload-env`) before it is stored,
 * opened only to send it to the node's own agent over its tunnel, and
 * dropped when the node is released. Nothing here logs.
 */

/** Purpose label of the key that seals workload env. */
export const WORKLOAD_ENV_PURPOSE = "node-workload-env";

interface SealedEnv {
	env: NodeEnv;
	sidecars: Record<string, NodeEnv>;
}

/**
 * The effective caps of a workload: each asked-for value, bounded by the
 * config's maximum (422 above it), the maximum where none was asked for.
 */
export function effectiveLimits(
	max: NodeLimits,
	asked: Partial<NodeLimits> | undefined
): NodeLimits {
	const limits = { ...max };
	for (const key of Object.keys(max) as (keyof NodeLimits)[]) {
		const value = asked?.[key];
		if (value === undefined) {
			continue;
		}
		if (value > max[key]) {
			throw nodeNotAllowed(
				`limits.${key} ${value} is above the maximum ${max[key]}`
			);
		}
		limits[key] = value;
	}
	return limits;
}

export class WorkloadSealer {
	private readonly box: SecretBox;

	constructor(secrets: string | readonly PlatformSecret[]) {
		this.box = new SecretBox(secrets, WORKLOAD_ENV_PURPOSE);
	}

	/** The stored form of a requested workload (generation 0, nothing reported yet). */
	stored(workload: NodeWorkload): NodeWorkloadFields {
		const sealed: SealedEnv = {
			env: workload.env,
			sidecars: Object.fromEntries(
				workload.sidecars.map((sidecar) => [sidecar.name, sidecar.env])
			),
		};
		const sidecars: NodeSidecarFields[] = workload.sidecars.map((sidecar) => ({
			args: [...sidecar.args],
			image: sidecar.image,
			name: sidecar.name,
		}));
		return {
			dataPath: workload.dataPath,
			generation: 0,
			healthPath: workload.healthPath,
			healthyAt: null,
			httpsReadyAt: null,
			image: workload.image,
			port: workload.port,
			restarts: 0,
			sealedEnv: this.box.seal(JSON.stringify(sealed)),
			sidecars,
			since: null,
			state: "pending",
		};
	}

	/**
	 * What the node's agent runs: the workload with its env opened. Throws
	 * when the env is gone (released) or no configured key opens it.
	 */
	forAgent(node: {
		limits: NodeLimits | null;
		ports: readonly NodePort[];
		workload: NodeWorkloadFields | null;
	}): NodeAgentWorkload | null {
		const { limits, workload } = node;
		if (!(workload && limits)) {
			return null;
		}
		const opened = workload.sealedEnv
			? this.box.open(workload.sealedEnv)
			: null;
		if (opened === null) {
			throw new Error("The workload env cannot be opened");
		}
		const env = JSON.parse(opened) as SealedEnv;
		return {
			dataPath: workload.dataPath,
			env: env.env,
			generation: workload.generation,
			healthPath: workload.healthPath,
			// The HTTPS front is the operator's config: ./node-https.ts adds it.
			https: null,
			image: workload.image,
			limits,
			port: workload.port,
			publish: node.ports
				.filter((port) => port.port === workload.port)
				.map((port) => port.protocol),
			sidecars: workload.sidecars.map((sidecar) => ({
				args: [...sidecar.args],
				env: env.sidecars[sidecar.name] ?? {},
				image: sidecar.image,
				name: sidecar.name,
			})),
		};
	}

	/**
	 * `text` with every env value of the workload replaced by `[redacted]`
	 * (a message the agent reported goes into the node's `error`).
	 */
	scrub(workload: NodeWorkloadFields | null, text: string): string {
		const opened = workload?.sealedEnv
			? this.box.open(workload.sealedEnv)
			: null;
		if (opened === null) {
			return text;
		}
		const env = JSON.parse(opened) as SealedEnv;
		const secrets = [
			...Object.values(env.env),
			...Object.values(env.sidecars).flatMap((values) => Object.values(values)),
		]
			.filter((value) => value.length >= 4)
			.sort((a, b) => b.length - a.length);
		let out = text;
		for (const secret of secrets) {
			out = out.split(secret).join("[redacted]");
		}
		return out;
	}
}
