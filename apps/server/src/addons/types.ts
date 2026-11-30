import type {
	GameServerDoc,
	GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type {
	AddonDefinition,
	AddonId,
	ServerAddonDto,
} from "@alchemy/shared/addons";

import type { AppConfig } from "../config";
import type { AppDeps } from "../types";

/** Fields of a server record an add-on reads (hydrated or lean, partial selections). */
export type AddonServerRecord = Partial<GameServerFields>;

/** Platform settings that decide whether an add-on can be sold. */
export type AddonConfig = Pick<
	AppConfig,
	"billingMode" | "polarProducts" | "stableIp"
>;

/**
 * What the catalog answer needs to say whether the platform provides an
 * entry now: the add-on settings plus the services behind the included
 * entries (DNS zone for addresses and domains, a bucket for offsite copies).
 */
export type AddonCatalogConfig = AddonConfig &
	Pick<AppConfig, "backupS3" | "dnsZone">;

/** What an add-on branch reports about one server (`registerAddonStatus`). */
export interface AddonServerStatus {
	/** Resource add-ons: how many things the server has (databases). */
	count?: number;
	/** Whether the add-on is on for the server. */
	on: boolean;
}

/**
 * How an add-on without a switch handler (a resource add-on such as
 * databases) reports itself, registered by its own branch with
 * `registerAddonStatus`, so the catalog code needs none of its code.
 */
export interface AddonStatusSource {
	/** Whether the platform sells it now (absent: whenever it is "available" in the catalog). */
	offered?: (config: AddonConfig) => boolean;
	/** Reads the server record only (no database call: the DTO is built synchronously). */
	status: (server: AddonServerRecord) => AddonServerStatus;
}

/** What a switch writes, computed before the save (one add-on per request). */
export interface AddonUpdate {
	/** The add-on being switched; null when the request switches none. */
	addonId: AddonId | null;
	/** Activity labels of the change (empty: nothing changes). */
	changes: string[];
	/** The add-on was turned off (its subscription is canceled after the save). */
	disabled: boolean;
	/** Whether the server has the add-on after the request. */
	on: boolean;
	set: Record<string, unknown>;
}

/** How a saved switch reached the stack (see `applyStaticIpToStack`). */
export interface AddonStackApplied {
	apply: "network" | "none" | "restart";
	server: GameServerDoc;
}

export type AddonStackDeps = Pick<AppDeps, "queue" | "store">;

export interface AddonUser {
	email: string;
	id: string;
	name: string;
}

/** Activity entry an add-on writes (its own texts and types). */
export interface AddonActivity {
	message: string;
	type: string;
}

/**
 * The server side of one catalog entry (`@alchemy/shared/addons`): what
 * the generic routes, the usage meter and subscription billing call.
 * Adding an add-on means one catalog entry and one handler; the billing
 * code loops over {@link ADDON_HANDLERS} and needs no change.
 */
export interface AddonHandler {
	readonly addon: AddonDefinition;
	/** Effects after the switch is saved: subscription, capacity, activity. */
	afterSave: (
		deps: Pick<AppDeps, "billing" | "capacity">,
		update: AddonUpdate,
		server: GameServerDoc,
		userId: string,
		restart: boolean
	) => Promise<void>;
	/** Applies a saved switch to the stack (restart or network redeploy). */
	applyToStack: (
		deps: AddonStackDeps,
		server: GameServerDoc,
		reason: string
	) => Promise<AddonStackApplied>;
	/**
	 * Throws the add-on's own refusal when it cannot be turned on for this
	 * server (catalog `notOfferedOn`, platform without support).
	 */
	assertAvailable: (
		server: { trial?: { active?: boolean } | null },
		config: AddonConfig
	) => void;
	/**
	 * Extra fields of its `GameServerDto.addons` entry (optional; extra
	 * storage: `quantity`, `dataDiskGb`).
	 */
	dtoFields?: (
		server: AddonServerRecord
	) => Pick<ServerAddonDto, "dataDiskGb" | "quantity">;
	/** Whether the add-on is on, from the record. */
	isOn: (server: AddonServerRecord) => boolean;
	/** Chosen at create, its own checkout still unpaid (subscription billing). */
	isPending: (server: AddonServerRecord) => boolean;
	/** Short name used in activity and log texts ("Static IP"). */
	readonly label: string;
	/** Usage billing. */
	readonly meter: {
		/** Whether the minute is billed (on, and not grandfathered). */
		billed: (server: AddonServerRecord) => boolean;
		/**
		 * Journal flag older builds wrote and read (`pendingMeter.<key>`);
		 * still written so a rollback replays the same minutes.
		 */
		legacyJournalKey?: "staticIp";
		/**
		 * Usage record fields `minutes<key>`, `reportedMinutes<key>` and
		 * `inflightMinutes<key>` (declared in the usage record model).
		 */
		recordKey: string;
		/** Server fields `billed` and `units` read (meter projection). */
		select: Record<string, 1>;
		/**
		 * Add-ons sold by quantity: units billed per minute (extra storage:
		 * GB, so its record fields count GB-minutes). Absent: 1.
		 */
		units?: (server: AddonServerRecord) => number;
	};
	/** Whether the platform sells it right now (catalog `offered`). */
	offered: (config: AddonConfig) => boolean;
	/**
	 * Plans a switch requested by `user` (validation, consent, capacity;
	 * 402 `checkout_required` with the checkout URL when it is bought
	 * through its own subscription first).
	 */
	plan: (
		deps: Pick<AppDeps, "billing" | "capacity" | "config">,
		server: GameServerDoc,
		enabled: boolean | undefined,
		user: AddonUser
	) => Promise<AddonUpdate>;
	/**
	 * Subscription billing: its own Polar product and subscription. Absent
	 * for add-ons not sold with subscription billing (extra storage); the
	 * billing code then skips them.
	 */
	readonly subscription?: {
		activity: {
			/** Its subscription was revoked by a switch off or a delete. */
			canceled: string;
			/** The plan was paid, the add-on chosen at create still needs its checkout. */
			pending: AddonActivity;
		};
		/** Prefix of log lines ("static ip"). */
		logName: string;
		/** Extra fields reset when its subscription lapses. */
		offExtra: Record<string, unknown>;
		/** Its subscription lapsed and the add-on is off: apply it and log. */
		onLapsed: (
			deps: AddonStackDeps,
			updated: GameServerDoc | null,
			serverId: string,
			reason: string,
			subscriptionId: string
		) => Promise<void>;
		/** Its checkout was paid and the add-on is on: apply it and log. */
		onPaid: (
			deps: AddonStackDeps,
			updated: GameServerDoc,
			subscriptionId: string | null
		) => Promise<void>;
		/** Record paths of its state. */
		paths: {
			checkoutId: string;
			on: string;
			requested: string;
			subscriptionId: string;
		};
		read: (server: AddonServerRecord) => {
			checkoutId: string | null;
			/** The stored on flag (not the pre-v5 default). */
			onStored: boolean;
			requested: boolean;
			subscriptionId: string | null;
		};
	};
}
