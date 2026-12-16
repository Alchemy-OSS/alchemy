import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { expectBarBacked, expectHealthyPage } from "../../src/lib/flow-page";
import { deleteServer, isRunning, waitForServer } from "../../src/lib/servers";
import { walkToConfigureStep } from "../../src/lib/wizard";

const SERVER_PATH = /\/servers\/([^/?#]+)$/;

test("the deploy wizard ends in a running server", async ({
	account: _account,
	api,
	isMobile,
	page,
	problems,
}) => {
	await walkToConfigureStep(page);
	await page.getByLabel("Server name").fill("e2e-flow");
	await page
		.getByRole("checkbox", { name: /Minecraft End User License Agreement/ })
		.check();
	await expectHealthyPage(page, "deploy-configure", problems);
	if (isMobile) {
		await expectBarBacked(page);
	}
	await page
		.getByRole("button", { name: /Deploy server/ })
		.last()
		.click();
	await page.waitForURL(SERVER_PATH);
	const id = SERVER_PATH.exec(new URL(page.url()).pathname)?.[1] ?? "";
	await waitForServer(api, id, isRunning, "running");
	await expect(page.getByText(/running/i).first()).toBeVisible();
	await expectHealthyPage(page, "deploy-running", problems);
	await deleteServer(api, id);
});
