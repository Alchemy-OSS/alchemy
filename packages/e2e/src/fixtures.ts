import type { GameServerDto } from "@alchemy/shared/api";
import { test as base, type Page } from "@playwright/test";

import { useOwnClientIp as ownClientIp } from "./lib/account-security";
import { type Account, newAccount, signUp } from "./lib/accounts";
import { Api } from "./lib/api";
import {
	createServer,
	deleteServer,
	isRunning,
	waitForServer,
} from "./lib/servers";
import { WEB_URL } from "./stack/config";

export interface E2eFixtures {
	/** A fresh, verified, signed-in account in the test's browser context. */
	account: Account;
	/** JSON API client sharing the browser context's cookies. */
	api: Api;
	/** Errors the test's page raised or logged so far. */
	problems: string[];
	/** A running Minecraft (fake game) server owned by `account`, deleted afterwards. */
	server: GameServerDto;
	/** `${WEB_URL}/servers/<server id>`. */
	serverUrl: string;
}

/**
 * What signing in through the page leaves in the browser (the web app's
 * `SIGNED_IN_HINT_KEY`). Once per tab, so signing out still removes it.
 */
function rememberSignIn(): void {
	try {
		if (!sessionStorage.getItem("e2e:signed-in")) {
			sessionStorage.setItem("e2e:signed-in", "1");
			localStorage.setItem("alchemy:signed-in", "1");
		}
	} catch {
		// about:blank has no storage
	}
}

function attachDiagnostics(page: Page, problems: string[]): void {
	page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
	page.on("console", (message) => {
		if (message.type() === "error") {
			problems.push(`console: ${message.text().slice(0, 400)}`);
		}
	});
}

/**
 * Each test seeds its own data: no state is passed between specs. Browser
 * errors are attached to the report of a failing test. Its page calls the API
 * from an address of its own: all tests together would pass the limit per IP.
 */
export const test = base.extend<E2eFixtures>({
	account: async ({ api, context }, use, testInfo) => {
		const account = newAccount(testInfo.project.name);
		await signUp(api, account);
		await context.addInitScript(rememberSignIn);
		await use(account);
	},
	api: async ({ context }, use) => {
		await use(new Api(context.request));
	},
	page: async ({ page, problems }, use, testInfo) => {
		attachDiagnostics(page, problems);
		await ownClientIp(page);
		await use(page);
		if (testInfo.status !== testInfo.expectedStatus && problems.length > 0) {
			await testInfo.attach("browser-errors", {
				body: problems.join("\n"),
				contentType: "text/plain",
			});
		}
	},
	problems: async ({ context: _context }, use) => {
		await use([]);
	},
	server: async ({ account: _account, api }, use) => {
		const created = await createServer(api);
		const running = await waitForServer(api, created.id, isRunning, "running");
		await use(running ?? created);
		await deleteServer(api, created.id);
	},
	serverUrl: async ({ server }, use) => {
		await use(`${WEB_URL}/servers/${server.id}`);
	},
});
