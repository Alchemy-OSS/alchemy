import { expect, type Locator, type Page } from "@playwright/test";

import { expectBottomDrawer } from "./flow-page";

/** The list behind "More": of the server on a phone, of the tabs otherwise. */
const MORE_LIST = /^More (of|sections)/;

/** A panel section: the link's text and the last part of its address. */
export interface PanelSection {
	label: string;
	path: string;
}

/**
 * Open a section of the server panel as a person does: the tab strip on a
 * desktop, the bottom bar on a phone, "More" where it is folded away.
 */
export async function openPanelSection(
	page: Page,
	{ label }: PanelSection,
	isMobile: boolean
): Promise<void> {
	const nav = page.getByRole("navigation", {
		exact: true,
		name: isMobile ? "Server sections" : "Server panel",
	});
	// The first section is never folded: once it is there, the rest is too.
	await expect(
		nav.getByRole("link", { exact: true, name: "Overview" })
	).toBeVisible();
	const direct = nav.getByRole("link", { exact: true, name: label });
	if (await direct.isVisible()) {
		await direct.click();
		return;
	}
	await nav.getByRole("button").last().click();
	if (isMobile) {
		await expectBottomDrawer(page, page.getByRole("dialog"));
	}
	await page
		.getByRole("list", { name: MORE_LIST })
		.getByRole("link", { exact: true, name: label })
		.click();
}

/** Open the account menu: the sidebar's on a desktop, "More" on a phone. */
export async function openAccountMenu(
	page: Page,
	isMobile: boolean
): Promise<Locator> {
	if (isMobile) {
		await page.getByRole("button", { exact: true, name: "More" }).click();
		const drawer = page.getByRole("dialog");
		await expectBottomDrawer(page, drawer);
		return drawer;
	}
	await page.getByRole("button", { name: "Account menu" }).click();
	return page.getByRole("menu");
}
