import { expect, type Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { openPanelSection } from "../../src/lib/flow-nav";
import { expectBottomDrawer, expectHealthyPage } from "../../src/lib/flow-page";
import { expectTerminal, sendConsoleCommand } from "../../src/lib/terminal";

/** Every section a Minecraft server has, in the order of the tab strip. */
const SECTIONS = [
	{ label: "Console", path: "/console" },
	{ label: "Files", path: "/files" },
	{ label: "Players", path: "/players" },
	{ label: "Mods", path: "/mods" },
	{ label: "Worlds", path: "/worlds" },
	{ label: "Backups", path: "/backups" },
	{ label: "Schedules", path: "/schedules" },
	{ label: "Activity", path: "/activity" },
	{ label: "Add-ons", path: "/addons" },
	{ label: "Settings", path: "/settings" },
	{ label: "Overview", path: "" },
] as const;

/** An open dialog: in the middle on a desktop, a bottom drawer on a phone. */
async function expectDialog(
	page: Page,
	role: "alertdialog" | "dialog",
	isMobile: boolean,
	name: string
): Promise<void> {
	const dialog = page.getByRole(role);
	await expect(dialog).toBeVisible();
	await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
	if (isMobile) {
		await expectBottomDrawer(page, dialog);
	}
}

test("every section of the server panel opens from its navigation and is whole", async ({
	isMobile,
	page,
	problems,
	server,
	serverUrl,
}) => {
	await page.goto("/dashboard");
	await expectHealthyPage(page, "dashboard", problems);
	await page.getByRole("link", { name: server.name }).first().click();
	await expect(page).toHaveURL(serverUrl);
	await expectHealthyPage(page, "panel-overview", problems);
	for (const section of SECTIONS) {
		await test.step(section.label, async () => {
			await openPanelSection(page, section, isMobile);
			await expect(page).toHaveURL(`${serverUrl}${section.path}`);
			await expectHealthyPage(
				page,
				`panel-${section.label.toLowerCase()}`,
				problems
			);
		});
	}
});

test("server work: run a command, make a backup, open the dialogs", async ({
	isMobile,
	page,
	problems,
	serverUrl,
}) => {
	await test.step("console", async () => {
		await page.goto(`${serverUrl}/console`);
		await expectTerminal(page, /Done \(/);
		await sendConsoleCommand(page, "say hello from the flow walk");
		await expectTerminal(page, /\[Server\] hello from the flow walk/);
		await expectHealthyPage(page, "console-command", problems);
	});

	await test.step("backups", async () => {
		await page.goto(`${serverUrl}/backups`);
		const nameField = page.getByLabel("Backup name");
		// Phones hide the field and use the name it starts with.
		if (!isMobile) {
			await nameField.fill("flow-walk");
		}
		const name = await nameField.inputValue();
		await page.getByRole("button", { name: "Create backup" }).click();
		const row = page.getByRole("row", { name });
		await expect(row.getByText(/ready/i)).toBeVisible({ timeout: 60_000 });
		await expectHealthyPage(page, "backup-ready", problems);
		await row.getByRole("button", { name: `Restore ${name}` }).click();
		await expectDialog(page, "alertdialog", isMobile, "restore-dialog");
		await page.getByRole("button", { name: "Cancel" }).click();
	});

	await test.step("settings", async () => {
		await page.goto(`${serverUrl}/settings`);
		await page.getByRole("button", { name: "Add channel" }).first().click();
		await expectDialog(page, "dialog", isMobile, "channel-dialog");
	});
});
