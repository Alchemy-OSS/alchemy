import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import {
	API_URL,
	apiPort,
	DOCS_URL,
	MAIL_SINK_URL,
	WEB_MODE,
	WEB_URL,
	webPort,
} from "./config";

/** Operators of the e2e stack: the flow walk signs one up per width. */
export const E2E_ADMIN_EMAILS = {
	desktop: "e2e-admin-desktop@example.com",
	phone: "e2e-admin-phone@example.com",
} as const;

/** Admins without a second step yet: each test takes one per width. */
export const E2E_NEW_ADMIN_EMAILS = {
	app: {
		desktop: "e2e-new-admin-app-desktop@example.com",
		phone: "e2e-new-admin-app-phone@example.com",
	},
	/** Loses the device in the reset test. */
	lost: {
		desktop: "e2e-new-admin-lost-desktop@example.com",
		phone: "e2e-new-admin-lost-phone@example.com",
	},
	passkey: {
		desktop: "e2e-new-admin-passkey-desktop@example.com",
		phone: "e2e-new-admin-passkey-phone@example.com",
	},
	/** Resets the one who lost the device. */
	reset: {
		desktop: "e2e-new-admin-reset-desktop@example.com",
		phone: "e2e-new-admin-reset-phone@example.com",
	},
} as const;

const ADMIN_EMAILS = [
	...Object.values(E2E_ADMIN_EMAILS),
	...Object.values(E2E_NEW_ADMIN_EMAILS).flatMap((emails) =>
		Object.values(emails)
	),
];

const ENV_KEY = /^([A-Z][A-Z0-9_]*)=/;

/** Variable names declared (`KEY=`) in a varlock `.env.schema` or a `.env` file. */
export function envFileKeys(text: string): string[] {
	const keys: string[] = [];
	for (const line of text.split("\n")) {
		const match = ENV_KEY.exec(line.trim());
		if (match?.[1]) {
			keys.push(match[1]);
		}
	}
	return keys;
}

function keysOf(path: string): string[] {
	return existsSync(path) ? envFileKeys(readFileSync(path, "utf8")) : [];
}

/**
 * Child env = the host env without any variable the app's schema declares
 * (so a developer's shell or a CI-wide secret never leaks into the e2e
 * stack), plus `values`. Keys that only a local, git-ignored `.env` sets are
 * shadowed with "" because varlock would otherwise read them from the file.
 */
export function isolatedEnv(options: {
	dotEnvPath: string;
	schemaPath: string;
	values: Record<string, string>;
}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of keysOf(options.schemaPath)) {
		delete env[key];
	}
	for (const key of keysOf(options.dotEnvPath)) {
		env[key] = "";
	}
	return { ...env, ...options.values };
}

function secret(): string {
	return randomBytes(32).toString("hex");
}

const billing: Record<string, string> = {
	BILLING_MODE: "disabled",
	POLAR_PRODUCTS: "{}",
};

/** Turns billing on for a stack not started yet (the Polar sandbox run). */
export function setBilling(values: Record<string, string>): void {
	Object.assign(billing, values);
}

/** API env: local provisioner, billing off, e2e seams on, fresh secrets per run. */
export function apiValues(input: {
	caBundlePath: string;
	databaseUrl: string;
	repoRoot: string;
}): Record<string, string> {
	return {
		ADMIN_EMAILS: ADMIN_EMAILS.join(","),
		ADMIN_TOKEN: secret(),
		AGENT_LOG_LEVEL: "info",
		BETTER_AUTH_SECRET: secret(),
		BETTER_AUTH_URL: API_URL,
		CORS_ORIGIN: WEB_URL,
		DATABASE_URL: input.databaseUrl,
		E2E_MAIL_SINK_URL: `${MAIL_SINK_URL}/`,
		E2E_TEST_ROUTES: "1",
		MAX_SERVERS_PER_USER: "20",
		NODE_ENV: "development",
		// Trusts the stack's self-signed webhook receiver (plus the host's CAs).
		NODE_EXTRA_CA_CERTS: input.caBundlePath,
		NOTIFY_ALLOW_PRIVATE_HOSTS: "1",
		POLAR_SUCCESS_URL: `${WEB_URL}/success`,
		PORT: String(apiPort),
		PROVISIONER_DRAIN_MS: "0",
		PROVISIONER_DRIVER: "local",
		PUBLIC_API_URL: API_URL,
		PUBLIC_WEB_URL: WEB_URL,
		REPO_ROOT: input.repoRoot,
		// Off by default in the product. The end-to-end stack opts in, because
		// its trial specs (static IP refused on a trial, the trial card) need it.
		TRIAL_ENABLED: "1",
		WAKER_TOKEN: secret(),
		...billing,
	};
}

/** Web env: points the app at the e2e API. */
export function webValues(): Record<string, string> {
	return {
		// Only read at build time by `next build`; `next dev` reads them here.
		ALLOW_LOCAL_DOCS_URL: "1",
		NEXT_PUBLIC_DOCS_URL: DOCS_URL,
		NEXT_PUBLIC_SERVER_URL: API_URL,
		NEXT_PUBLIC_SITE_URL: WEB_URL,
		NEXT_TELEMETRY_DISABLED: "1",
		NODE_ENV: WEB_MODE === "start" ? "production" : "development",
		PORT: String(webPort),
	};
}

/**
 * The env a production web build for the e2e stack needs (the values
 * `next build` inlines), as e2e.yml sets them.
 */
export function productionBuildEnv(): Record<string, string> {
	return {
		ALLOW_LOCAL_DOCS_URL: "1",
		NEXT_PUBLIC_DOCS_URL: DOCS_URL,
		NEXT_PUBLIC_SERVER_URL: API_URL,
		NEXT_PUBLIC_SITE_URL: WEB_URL,
	};
}

/** Shell command that makes the production build `E2E_WEB_MODE=start` serves. */
export function productionBuildCommand(): string {
	const assignments = Object.entries(productionBuildEnv())
		.map(([key, value]) => `${key}=${value}`)
		.join(" ");
	return `${assignments} bun run --cwd apps/web build`;
}
