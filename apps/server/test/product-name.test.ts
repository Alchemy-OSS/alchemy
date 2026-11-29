/**
 * The product is called "Alchemy" wherever a customer reads its name: emails,
 * notifications, the assistant and the authenticator app entry. The older
 * name "Alchemy Game Cloud" must not come back in the server.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { TWO_FACTOR_ISSUER } from "@alchemy/shared/account-security";
import { Glob } from "bun";

import {
	inviteEmail,
	passwordResetEmail,
	verificationEmail,
} from "../src/lib/email";
import { buildPayload, discordBody } from "../src/notifications/render";

const OLD_NAME = "Game Cloud";
const SRC = join(import.meta.dir, "..", "src");

describe("product name", () => {
	const input = { name: "Sam", to: "sam@example.com", url: "https://x.test/a" };

	test("emails say Alchemy", () => {
		const verify = verificationEmail(input);
		expect(verify.subject).toBe("Verify your email address for Alchemy");
		expect(verify.text).toContain(
			"If you did not create an Alchemy account you can ignore this email."
		);
		const reset = passwordResetEmail(input);
		expect(reset.subject).toBe("Reset your Alchemy password");
		expect(reset.html).toContain(
			"<p>Someone asked to reset the password of this Alchemy account.</p>"
		);
		const invite = inviteEmail({
			inviterName: "Ana",
			serverName: "Survival",
			to: "sam@example.com",
			url: "https://x.test/i",
		});
		expect(invite.text).toStartWith(
			'Ana invited you to help manage the game server "Survival" on Alchemy.'
		);
		for (const message of [verify, reset, invite]) {
			const all = `${message.subject}\n${message.text}\n${message.html}`;
			expect(all).not.toContain(OLD_NAME);
		}
	});

	test("Discord notifications are sent as Alchemy", () => {
		const event = {
			data: {},
			event: "disk.low" as const,
			message: "Disk 95% full",
			occurredAt: new Date("2026-11-28T10:00:00Z"),
			server: { id: "srv_1", name: "My server" },
		};
		const body = discordBody(
			buildPayload("out_1", event),
			"https://app.test"
		) as {
			embeds: { footer: { text: string } }[];
			username: string;
		};
		expect(body.username).toBe("Alchemy");
		expect(body.embeds[0]?.footer.text).toBe("Alchemy");
		const testRun = discordBody(
			buildPayload("out_2", { ...event, test: true }),
			"https://app.test"
		) as { embeds: { footer: { text: string } }[] };
		expect(testRun.embeds[0]?.footer.text).toBe("Alchemy · test notification");
	});

	test("authenticator apps show Alchemy for new setups", () => {
		expect(TWO_FACTOR_ISSUER).toBe("Alchemy");
	});

	test("no server source file carries the old name", () => {
		const hits: string[] = [];
		for (const file of new Glob("**/*.ts").scanSync(SRC)) {
			if (readFileSync(join(SRC, file), "utf8").includes(OLD_NAME)) {
				hits.push(file);
			}
		}
		expect(hits).toEqual([]);
	});
});
