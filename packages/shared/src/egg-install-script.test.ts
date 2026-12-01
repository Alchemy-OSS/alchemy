/**
 * The standard SteamCMD install script check: every line must be a known
 * one; the reasons name line numbers, never the text of the script.
 */
import { describe, expect, test } from "bun:test";

import { STANDARD_SCRIPT } from "./egg-fixtures.test-helper";
import { checkInstallScript } from "./egg-install-script";

describe("checkInstallScript", () => {
	test("the standard script is accepted, with Windows line ends too", () => {
		expect(checkInstallScript(STANDARD_SCRIPT)).toEqual({
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
			appId: "${SRCDS_APPID}",
			login: "anonymous",
			reasons: [],
		});
		const windows = STANDARD_SCRIPT.replaceAll("\n", "\r\n");
		expect(checkInstallScript(windows).reasons).toEqual([]);
	});

	test("comments and blank lines are free, commands are not", () => {
		const commented = `${STANDARD_SCRIPT}\n\n## anything goes in a comment: rm -rf /\n`;
		expect(checkInstallScript(commented).reasons).toEqual([]);
		const hidden = `${STANDARD_SCRIPT}\ncd /tmp; rm -rf /mnt/server`;
		expect(checkInstallScript(hidden).reasons).not.toEqual([]);
		const afterComment = `${STANDARD_SCRIPT}\nmkdir -p /mnt/server/x # ok\nmkdir -p /mnt/server/x ; id # no`;
		expect(checkInstallScript(afterComment).reasons.join()).toContain(
			"script lines 13"
		);
	});

	test("a literal app id and the Steam account switch are read", () => {
		const literal = STANDARD_SCRIPT.replace(
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
			"${SRCDS_APPID}",
			"740"
		);
		expect(checkInstallScript(literal).appId).toBe("740");
		// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
		const accountLogin = "${STEAM_USER} ${STEAM_PASS} ${STEAM_AUTH}";
		const account = STANDARD_SCRIPT.replace(
			"+login anonymous",
			`+login ${accountLogin}`
		);
		expect(checkInstallScript(account)).toMatchObject({
			login: accountLogin,
			reasons: [],
		});
	});
});
