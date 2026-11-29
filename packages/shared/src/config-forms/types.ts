/**
 * Types of the game config forms: a schema per config file that the panel
 * shows as a form instead of the raw text editor.
 */

/** How a config file is written on disk. */
export type ConfigDialect =
	/** Minecraft Java `server.properties` (java.util.Properties escapes). */
	| "java-properties"
	/** Minecraft Bedrock `server.properties` (plain `key=value`, no escapes). */
	| "bedrock-properties"
	/** Source engine `.cfg` files (`cvar value` or `cvar "value"`, `//` comments). */
	| "source-cfg";

/** Groups shown in the form, in this order. Unknown keys go in "Other settings". */
export const CONFIG_GROUPS = [
	"Players",
	"World",
	"Rules",
	"Network",
	"Advanced",
] as const;
export type ConfigGroup = (typeof CONFIG_GROUPS)[number];

export interface ConfigChoice {
	/** Other spellings the game accepts for this choice (matched without case). */
	aliases?: string[];
	label: string;
	/** Value written to the file. */
	value: string;
}

/**
 * A value that something else sets, so editing it here is blocked or warned
 * about:
 * - `variable`: the game image writes over this key on every start, from
 *   the named startup variable (change it on the Settings tab) or, with no
 *   variable, from a value it makes itself.
 * - `worlds`: the active world is chosen on the Worlds tab.
 * - `network`: Alchemy's port mapping depends on it; changing it stops
 *   players from connecting.
 * - `startup-also`: also set by a startup variable at launch; both places
 *   should agree, editing stays allowed.
 */
export type ConfigManagedBy =
	| { kind: "network" }
	| { kind: "startup-also"; variable: string }
	| { kind: "variable"; variable?: string }
	| { kind: "worlds" };

interface ConfigFieldBase {
	/** Value the game uses when the key is missing, as written in the file. */
	default: string;
	group: ConfigGroup;
	/** One short line in plain words. */
	help: string;
	key: string;
	/** Plain label a non-technical player understands. */
	label: string;
	/**
	 * Only show this field when the key is in the file (keys that newer game
	 * versions no longer read, kept for servers on older versions).
	 */
	legacy?: boolean;
	managedBy?: ConfigManagedBy;
	/** The game reads the change only after a restart. */
	needsRestart: boolean;
	/** Show as a password field. */
	secret?: boolean;
}

export interface ConfigTextField extends ConfigFieldBase {
	type: "text";
}

export interface ConfigNumberField extends ConfigFieldBase {
	/** Whole numbers only (the default). */
	integer?: boolean;
	max?: number;
	min?: number;
	type: "number";
}

export interface ConfigToggleField extends ConfigFieldBase {
	type: "toggle";
}

export interface ConfigChoiceField extends ConfigFieldBase {
	options: ConfigChoice[];
	type: "choice";
}

export type ConfigField =
	| ConfigChoiceField
	| ConfigNumberField
	| ConfigTextField
	| ConfigToggleField;

export interface ConfigFormSchema {
	dialect: ConfigDialect;
	fields: ConfigField[];
	id:
		| "bedrock-server-properties"
		| "cs2-server-cfg"
		| "java-server-properties"
		| "tf2-server-cfg";
	/** Where every key, type, range and default was taken from. */
	sources: string[];
	title: string;
	/** Words written for a toggle that is on and off when the file has no style yet. */
	toggleWords: { off: string; on: string };
}
