/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	appBarItems,
	type MobileBarItem,
	mobileBarMode,
	publicBarItems,
	signInHref,
} from "./mobile-bar";

const BASE = "/servers/abc";
const DOCS = "https://docs.example.com";

function ids(items: MobileBarItem[]): string[] {
	return items.map((item) => item.id);
}

function activeIds(items: MobileBarItem[]): string[] {
	return ids(items.filter((item) => item.active));
}

describe("mobileBarMode", () => {
	test("a server panel gets the app's bar, like the list of servers", () => {
		expect(mobileBarMode(BASE, true)).toBe("app");
		expect(mobileBarMode(`${BASE}/files/edit`, true)).toBe("app");
		expect(mobileBarMode("/servers", true)).toBe("app");
		expect(mobileBarMode("/dashboard", true)).toBe("app");
	});

	test("account, settings and the operator view are the app", () => {
		for (const path of [
			"/account/security",
			"/settings/audit",
			"/admin",
			"/success",
		]) {
			expect(mobileBarMode(path, true)).toBe("app");
		}
	});

	test("deploy and support belong to the app only once signed in", () => {
		expect(mobileBarMode("/deploy", true)).toBe("app");
		expect(mobileBarMode("/support", true)).toBe("app");
		expect(mobileBarMode("/deploy", false)).toBe("public");
		expect(mobileBarMode("/support", null)).toBe("public");
	});

	test("pages that need an account keep their bar while the session loads", () => {
		expect(mobileBarMode("/dashboard", null)).toBe("app");
		expect(mobileBarMode(`${BASE}/console`, null)).toBe("app");
	});

	test("signed out, every page gets the public bar", () => {
		expect(mobileBarMode("/dashboard", false)).toBe("public");
		expect(mobileBarMode(BASE, false)).toBe("public");
	});

	test("marketing pages are public, signed in or not", () => {
		for (const path of ["/", "/pricing", "/games/minecraft", "/login"]) {
			expect(mobileBarMode(path, true)).toBe("public");
			expect(mobileBarMode(path, false)).toBe("public");
		}
	});

	test("a prefix only matches whole path segments", () => {
		expect(mobileBarMode("/dashboards", true)).toBe("public");
		expect(mobileBarMode("/deployment", true)).toBe("public");
	});
});

describe("appBarItems", () => {
	const items = (pathname: string) => appBarItems(pathname, { docsUrl: DOCS });

	test("shows the five destinations in order", () => {
		expect(ids(items("/dashboard"))).toEqual([
			"servers",
			"jump",
			"deploy",
			"docs",
			"more",
		]);
	});

	test("without a docs site there is no Docs item", () => {
		expect(ids(appBarItems("/dashboard", { docsUrl: null }))).toEqual([
			"servers",
			"jump",
			"deploy",
			"more",
		]);
	});

	test("marks exactly one item on each app page", () => {
		expect(activeIds(items("/dashboard"))).toEqual(["servers"]);
		expect(activeIds(items("/servers"))).toEqual(["servers"]);
		expect(activeIds(items(`${BASE}/console`))).toEqual(["servers"]);
		expect(activeIds(items("/deploy"))).toEqual(["deploy"]);
		expect(activeIds(items("/success"))).toEqual(["deploy"]);
		expect(activeIds(items("/support"))).toEqual(["more"]);
		expect(activeIds(items("/account/api-keys"))).toEqual(["more"]);
		expect(activeIds(items("/settings/security"))).toEqual(["more"]);
		expect(activeIds(items("/admin"))).toEqual(["more"]);
	});

	test("Jump to and More open something, the others are pages", () => {
		const byId = (id: string) =>
			items("/dashboard").find((item) => item.id === id);
		expect(byId("jump")?.href).toBeUndefined();
		expect(byId("more")?.href).toBeUndefined();
		expect(byId("servers")?.href).toBe("/dashboard");
		expect(byId("deploy")?.href).toBe("/deploy");
		expect(byId("docs")?.href).toBe(DOCS);
	});

	test("New server is the main button, in the centre", () => {
		const list = items("/dashboard");
		expect(ids(list.filter((item) => item.emphasis))).toEqual(["deploy"]);
		expect(list[2]?.id).toBe("deploy");
	});
});

describe("publicBarItems", () => {
	test("signed out: home, games, deploy, pricing, more", () => {
		const items = publicBarItems("/", { signedIn: false });
		expect(ids(items)).toEqual(["home", "games", "deploy", "pricing", "more"]);
		expect(activeIds(items)).toEqual(["home"]);
	});

	test("Deploy is the main button, in the centre", () => {
		const items = publicBarItems("/", { signedIn: false });
		expect(ids(items.filter((item) => item.emphasis))).toEqual(["deploy"]);
		expect(items.find((item) => item.id === "deploy")?.href).toBe("/deploy");
	});

	test("signed in, the centre is still the plus that deploys", () => {
		const items = publicBarItems("/pricing", { signedIn: true });
		expect(ids(items)).toEqual(["home", "games", "deploy", "pricing", "more"]);
		expect(activeIds(items)).toEqual(["pricing"]);
		const deploy = items.find((item) => item.id === "deploy");
		expect(deploy?.href).toBe("/deploy");
		expect(deploy?.label).toBe("New server");
		expect(ids(items.filter((item) => item.emphasis))).toEqual(["deploy"]);
	});

	test("Games opens a sheet and is current on a game page", () => {
		const items = publicBarItems("/games/minecraft", { signedIn: false });
		expect(activeIds(items)).toEqual(["games"]);
		expect(items.find((item) => item.id === "games")?.href).toBeUndefined();
	});

	test("the deploy wizard marks Deploy for a visitor", () => {
		expect(activeIds(publicBarItems("/deploy", { signedIn: false }))).toEqual([
			"deploy",
		]);
	});

	test("More is current on the pages it leads to", () => {
		for (const path of ["/login", "/signup", "/forgot-password", "/support"]) {
			expect(activeIds(publicBarItems(path, { signedIn: false }))).toEqual([
				"more",
			]);
		}
	});
});

describe("signInHref", () => {
	test("comes back to the page you were on", () => {
		expect(signInHref("/")).toBe("/login");
		expect(signInHref("/pricing")).toBe("/login?next=%2Fpricing");
		expect(signInHref("/games/minecraft")).toBe(
			"/login?next=%2Fgames%2Fminecraft"
		);
	});

	test("a sign-in page does not link to itself", () => {
		expect(signInHref("/login")).toBeNull();
		expect(signInHref("/signup")).toBeNull();
		expect(signInHref("/forgot-password")).toBeNull();
		expect(signInHref("/reset-password")).toBeNull();
	});
});
