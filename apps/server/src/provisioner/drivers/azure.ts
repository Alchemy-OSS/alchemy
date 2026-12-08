import { azureNodeCustomData } from "@alchemy/infra/azure-node-boot";
import { splitList } from "@alchemy/infra/boot-shell";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";

import type { AzureConfig } from "../../config-azure";
import {
	assertStartsAllowed,
	type StartsSwitch,
} from "../../lib/starts-paused";
import type { AzureVms } from "../../nodes/azure-vm";
import { gameServerNodeSpec, type NodeSpec } from "../../nodes/node-spec";
import { startsGame } from "../lifecycle";
import type { DriverContext, DriverResult, ProvisionDriver } from "./types";

/** How long a start waits for the agent's hello (boot, cloud-init, Docker). */
export const AZURE_AGENT_CONNECT_TIMEOUT_MS = 15 * 60_000;

export interface AzureDriverOptions extends StartsSwitch {
	agentConnectTimeoutMs?: number;
	azure: AzureConfig;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS, comma separated). */
	sshKeys: string | null;
	vms: AzureVms;
}

/**
 * `PROVISIONER_DRIVER=azure`: game servers as Azure nodes. A deploy creates
 * the node ({@link AzureVms.create}); a wake gives the stopped VM the new
 * agent token (its userData) and starts it; a redeploy does the same and
 * reboots a running VM so the agent picks the token up; a hibernate
 * deallocates the VM (disk and static IP kept, compute not billed); a
 * destroy deletes every resource; a network job updates the NSG only.
 * The game's data lives on the OS disk (no separate Volume), and the
 * server gets no DNS name or wake-on-connect from this driver: players use
 * the static public IP.
 */
export class AzureDriver implements ProvisionDriver {
	readonly name = "azure" as const;
	private readonly options: AzureDriverOptions;

	constructor(options: AzureDriverOptions) {
		this.options = options;
	}

	private spec(ctx: DriverContext): NodeSpec {
		return gameServerNodeSpec(ctx.server, this.options.azure.vmSize);
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const spec = this.spec(ctx);
		const { vms } = this.options;
		const scope = ctx.scope ?? null;
		if (scope === "network") {
			if (await vms.exists(spec)) {
				await vms.ensureNsg(spec);
				ctx.log(`Azure: inbound rules updated (${spec.ports.length} ports).`);
			} else {
				ctx.log("Azure: no VM yet; its ports apply when it is created.");
			}
			return {};
		}
		// The queue holds start jobs while starts are paused; this is the last guard.
		if (startsGame({ action: ctx.action, scope })) {
			assertStartsAllowed(this.options);
		}
		switch (ctx.action) {
			case "deploy":
			case "wake":
			case "redeploy":
				return await this.up(ctx, spec);
			case "hibernate":
				if (await vms.exists(spec)) {
					ctx.log("Azure: deallocating the VM (disk and IP kept)...");
					await vms.deallocate(spec);
				}
				return {};
			case "destroy":
				ctx.log("Azure: deleting the VM, its disk, NIC, IP and NSG...");
				await vms.delete(spec);
				return { hostname: null, ipv4: null, ipv6: null };
			default:
				throw new Error(`Unsupported action ${String(ctx.action)}`);
		}
	}

	/** Create or start the VM with this job's agent token, then wait for the agent. */
	private async up(ctx: DriverContext, spec: NodeSpec): Promise<DriverResult> {
		const { azure, controlPlaneUrl, vms } = this.options;
		const userData = nodeAgentEnv({
			controlPlaneUrl,
			nodeId: spec.id,
			token: ctx.agentToken,
		});
		if (await vms.exists(spec)) {
			await vms.ensureNsg(spec);
			await vms.setUserData(spec, userData);
			const state = await vms.powerState(spec);
			if (state === "running" || state === "starting") {
				ctx.log("Azure: rebooting the VM so the agent takes its new token...");
				await vms.restart(spec);
			} else {
				ctx.log(`Azure: starting the VM (${state ?? "unknown"})...`);
				await vms.start(spec);
			}
		} else {
			ctx.log(
				`Azure: creating a ${spec.size} VM in ${azure.location} with ${spec.ports.length} open ports...`
			);
			await vms.create(spec, {
				customData: azureNodeCustomData({
					agentBundleSha256: azure.agentBundleSha256,
					agentBundleUrl: azure.agentBundleUrl,
					authorizedKeys: splitList(this.options.sshKeys ?? undefined),
				}),
				userData,
			});
		}
		const ipv4 = await vms.publicIpv4(spec);
		await ctx.updateServer(ipv4 ? { ipv4 } : {});
		const timeoutMs =
			this.options.agentConnectTimeoutMs ?? AZURE_AGENT_CONNECT_TIMEOUT_MS;
		ctx.log(
			`Waiting for the agent to connect (up to ${Math.round(timeoutMs / 60_000)} min)...`
		);
		if (!(await ctx.waitForAgent(timeoutMs))) {
			if (ctx.signal.aborted) {
				throw new Error("azure job was aborted");
			}
			throw new Error(
				"The VM is up but its agent never connected (check its boot diagnostics and PUBLIC_API_URL)"
			);
		}
		ctx.log("Agent connected.");
		return { ipv4 };
	}
}
