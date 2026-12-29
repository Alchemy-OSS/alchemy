import { azureNodeCustomData } from "@alchemy/infra/azure-node-boot";
import { splitList } from "@alchemy/infra/boot-shell";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";
import { azurePlanSize, azureServerDiskGb } from "@alchemy/shared/azure-sizes";
import {
	isAzureLocation,
	LocationIdSchema,
	PLANS,
} from "@alchemy/shared/plans";

import { type AzureConfig, azureAgentBundle } from "../../config-azure";
import {
	assertStartsAllowed,
	type StartsSwitch,
} from "../../lib/starts-paused";
import { vmGone } from "../../nodes/azure-guard";
import { azureNames } from "../../nodes/azure-resources";
import type { AzurePowerState, AzureVms } from "../../nodes/azure-vm";
import {
	appliedInbound,
	gameServerNodeSpec,
	type NodeSpec,
	openPortsText,
} from "../../nodes/node-spec";
import {
	type AgentBundleSource,
	staticAgentBundle,
} from "../../services/agent-bundle-host";
import { isOutdated } from "../../services/fleet-dto";
import { startsGame } from "../lifecycle";
import { guardAzureAgent, updateAzureAgent } from "./azure-agent-update";
import { customerDiskGb, recordPlanStorageDisk } from "./azure-plan-storage";
import {
	fallBackToRegular,
	moveValueVm,
	type ValueRecorder,
	valueNodeSpec,
} from "./azure-value";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "./types";

/** How long a start waits for the agent's hello (boot, cloud-init, Docker). */
export const AZURE_AGENT_CONNECT_TIMEOUT_MS = 15 * 60_000;

export interface AzureDriverOptions extends StartsSwitch {
	/**
	 * Build id of the agent new VMs get. A server whose agent said another
	 * one gets the current agent at its next start; absent: never updated.
	 */
	agentBuildId?: () => string | null;
	agentConnectTimeoutMs?: number;
	azure: AzureConfig;
	/**
	 * Where new VMs download the agent; default the operator's
	 * `AZURE_AGENT_BUNDLE_URL` (admin servers: the bundle this API serves).
	 */
	bundle?: AgentBundleSource;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS, comma separated). */
	sshKeys: string | null;
	/** Issue #99: where Spot refusals of Value servers are recorded. */
	value?: ValueRecorder | null;
	vms: AzureVms;
}

/**
 * `PROVISIONER_DRIVER=azure`: game servers as Azure nodes. A deploy creates
 * the node ({@link AzureVms.create}); a wake gives the stopped VM the new
 * agent token (its userData) and starts it; a redeploy does the same and
 * reboots a running VM so the agent picks the token up; a hibernate
 * deallocates the VM (disk and static IP kept, compute not billed); a
 * destroy deletes every resource; a network job updates the node's NSG
 * only (`AZURE_NODE_NSG=node`; by default the subnet's NSG, the operator's,
 * carries the game ports and the job changes nothing, except for a server
 * that was closed to players, which has its own NSG in both modes).
 * The game's data lives on the OS disk (no separate Volume), and the
 * server gets no DNS name or wake-on-connect from this driver: players use
 * the static public IP. Disk floor: every deploy, redeploy and wake grows
 * an OS disk smaller than the plan's (`AzureVms.growOsDisk`, a PATCH of
 * the same managed disk: never recreated, never shrunk). Azure resizes an
 * OS disk only while its VM is deallocated, so a running VM is
 * deallocated first and then started instead of rebooted; the boot grows
 * the partition and file system (cloud-init growpart and resizefs). Extra
 * storage of a monthly plan is part of that floor (./azure-plan-storage.ts).
 *
 * Agent updates: the first-boot script installs the agent and runs once in
 * a VM's life, so a wake or redeploy of a server whose agent is not the
 * current build also installs that build (./azure-agent-update.ts).
 *
 * Cost guard: every create, start and reboot asks the guard inside
 * {@link AzureVms} first. A VM that existed and is gone (removed outside
 * Alchemy) is never recreated by a wake or a redeploy: only a deploy
 * creates, and a server that had an address is refused with
 * `resource_gone` instead.
 */
export class AzureDriver implements ProvisionDriver {
	readonly name = "azure" as const;
	private readonly options: AzureDriverOptions;

	constructor(options: AzureDriverOptions) {
		this.options = options;
	}

	/**
	 * The server's node: the size and region an operator chose for a
	 * complimentary server; for a customer server in an Azure region
	 * (`SERVER_CLOUD=azure`) its plan's size (`AZURE_PLAN_SIZES`) in that
	 * region, with the plan's Volume on the OS disk; else `AZURE_VM_SIZE`
	 * in `AZURE_LOCATION`. A Value server (issue #99) gets the size of its
	 * `valueCapacity`, on Spot while that says Spot (./azure-value.ts).
	 */
	private spec(ctx: Pick<DriverContext, "server">): NodeSpec {
		const { azure } = this.options;
		const { server } = ctx;
		const chosen =
			server.complimentary?.provider === "azure" ? server.complimentary : null;
		const plan = PLANS[server.planId];
		if (chosen) {
			// Issue #100: a complimentary server gets its plan's storage too,
			// so an operator's server is not left on the bare 32 GB disk.
			return {
				...gameServerNodeSpec(server, chosen.size),
				...(plan
					? {
							diskGb: azureServerDiskGb(
								plan.volumeGb + (server.extraStorageGb ?? 0)
							),
						}
					: {}),
				region: chosen.region,
			};
		}
		const location = LocationIdSchema.safeParse(server.location);
		const size = plan ? azurePlanSize(plan) : null;
		if (location.success && isAzureLocation(location.data) && plan && size) {
			return valueNodeSpec(server, {
				...gameServerNodeSpec(server, size),
				diskGb: customerDiskGb(plan, server),
				region: location.data,
			});
		}
		return gameServerNodeSpec(server, azure.vmSize);
	}

	private bundle(): AgentBundleSource {
		if (this.options.bundle) {
			return this.options.bundle;
		}
		const own = azureAgentBundle(this.options.azure);
		if (!own) {
			throw new Error("No agent bundle: set AZURE_AGENT_BUNDLE_URL");
		}
		return staticAgentBundle(own);
	}

	/** A sleeping server keeps its (deallocated) VM, so it must exist too. */
	async machineExists(server: DriverServer): Promise<boolean> {
		return await this.options.vms.exists(this.spec({ server }));
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const spec = this.spec(ctx);
		const { vms } = this.options;
		const scope = ctx.scope ?? null;
		if (scope === "network") {
			if (await vms.exists(spec)) {
				const own = await vms.applyNsg(spec);
				ctx.log(
					own
						? `Azure: inbound rules updated (${openPortsText(spec)}).`
						: "Azure: the subnet's network security group decides the ports (AZURE_NODE_NSG=subnet); nothing to update."
				);
			} else {
				ctx.log("Azure: no VM yet; its ports apply when it is created.");
			}
			return appliedInbound(ctx.server);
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

	/**
	 * Disk floor (issue #100): grow an OS disk smaller than the spec's in
	 * place. Azure resizes an OS disk only while its VM is deallocated, so
	 * a VM in any other state is deallocated first (and then started, not
	 * rebooted). Returns the power state to start from.
	 */
	private async growDisk(
		ctx: Pick<DriverContext, "log">,
		spec: NodeSpec,
		state: AzurePowerState | null
	): Promise<AzurePowerState | null> {
		const { vms } = this.options;
		const smallerGb = await vms.osDiskBelowSpec(spec);
		if (smallerGb === null) {
			return state;
		}
		if (state !== "deallocated") {
			ctx.log(
				`Azure: deallocating the VM to grow its disk from ${smallerGb} GB to ${spec.diskGb} GB (data kept)...`
			);
			await vms.deallocate(spec);
		}
		const grewFrom = await vms.growOsDisk(spec);
		if (grewFrom !== null) {
			ctx.log(`Azure: disk grown from ${grewFrom} GB to ${spec.diskGb} GB.`);
		}
		return "deallocated";
	}

	/**
	 * Start a stopped VM, or reboot a running one, with the job's agent env.
	 * A Value VM that Azure has no Spot capacity to start for is moved to
	 * regular capacity (./azure-value.ts).
	 */
	private async startOrRestart(
		ctx: DriverContext,
		spec: NodeSpec,
		userData: string
	): Promise<void> {
		const { vms } = this.options;
		const state = await this.growDisk(ctx, spec, await vms.powerState(spec));
		// Before the start: a start that fails does not undo the larger disk.
		await recordPlanStorageDisk(ctx, spec);
		try {
			if (state === "running" || state === "starting") {
				ctx.log("Azure: rebooting the VM so the agent takes its new token...");
				await vms.restart(spec, { userData });
			} else {
				ctx.log(`Azure: starting the VM (${state ?? "unknown"})...`);
				await vms.start(spec, { userData });
			}
		} catch (error) {
			const regular = await fallBackToRegular(
				ctx,
				spec,
				error,
				this.options.value
			);
			await vms.spot.move(regular, { userData });
		}
	}

	/**
	 * Create the VM. A refused Spot VM becomes a regular one (./azure-value.ts).
	 */
	private async createVm(
		ctx: DriverContext,
		spec: NodeSpec,
		userData: string
	): Promise<void> {
		const { azure, vms } = this.options;
		// A server that had its VM and lost it is not recreated by itself.
		if (ctx.action !== "deploy" && ctx.server.ipv4) {
			throw vmGone(azureNames(spec).vm);
		}
		const bundle = await this.bundle().resolve();
		ctx.log(
			`Azure: creating a ${spec.size} VM${spec.spot ? " on spare capacity" : ""} in ${spec.region ?? azure.location} with ${openPortsText(spec)}...`
		);
		const boot = {
			customData: azureNodeCustomData({
				agentBundleSha256: bundle.sha256,
				agentBundleUrl: bundle.url,
				authorizedKeys: splitList(this.options.sshKeys ?? undefined),
			}),
			userData,
		};
		try {
			await vms.create(spec, boot);
		} catch (error) {
			const regular = await fallBackToRegular(
				ctx,
				spec,
				error,
				this.options.value
			);
			// A refused Spot VM can be left in a failed state: a new server has no data yet.
			if (await vms.exists(spec)) {
				await vms.delete(spec);
			}
			await vms.create(regular, boot);
		}
	}

	/** Create or start the VM with this job's agent token, then wait for the agent. */
	private async up(ctx: DriverContext, spec: NodeSpec): Promise<DriverResult> {
		const { controlPlaneUrl, vms } = this.options;
		const userData = nodeAgentEnv({
			controlPlaneUrl,
			nodeId: spec.id,
			token: ctx.agentToken,
		});
		// Runs next to the wait for the agent, and never rejects.
		let guarded: Promise<void> | null = null;
		if (await vms.exists(spec)) {
			// The guard goes first: nothing is written while it says stopped.
			await vms.assertGuardOpen("start a VM");
			await vms.applyNsg(spec);
			const current = this.options.agentBuildId?.() ?? null;
			const outdated = isOutdated(ctx.server, current);
			const bundle = () => this.bundle();
			// A running VM gets the agent before its reboot, which then loads it.
			const before = outdated && (await vms.powerState(spec)) === "running";
			if (before) {
				await updateAzureAgent(ctx, vms, spec, { bundle, restart: false });
			}
			if (!(await moveValueVm(ctx, vms, spec, userData))) {
				await this.startOrRestart(ctx, spec, userData);
			}
			// A stopped VM runs no script: it gets the agent once it is up.
			if (outdated && !before) {
				await updateAzureAgent(ctx, vms, spec, { bundle, restart: true });
			}
			// The update brings this rule along; a current agent gets it alone.
			if (current !== null && !outdated) {
				guarded = guardAzureAgent(ctx, vms, spec);
			}
		} else {
			await this.createVm(ctx, spec, userData);
			await recordPlanStorageDisk(ctx, spec);
		}
		const ipv4 = await vms.publicIpv4(spec);
		await ctx.updateServer(ipv4 ? { ipv4 } : {});
		const timeoutMs =
			this.options.agentConnectTimeoutMs ?? AZURE_AGENT_CONNECT_TIMEOUT_MS;
		ctx.log(
			`Waiting for the agent to connect (up to ${Math.round(timeoutMs / 60_000)} min)...`
		);
		const [connected] = await Promise.all([
			ctx.waitForAgent(timeoutMs),
			guarded,
		]);
		if (!connected) {
			if (ctx.signal.aborted) {
				throw new Error("azure job was aborted");
			}
			throw new Error(
				"The VM is up but its agent never connected (check its boot diagnostics and PUBLIC_API_URL)"
			);
		}
		ctx.log("Agent connected.");
		return { ...appliedInbound(ctx.server), ipv4 };
	}
}
