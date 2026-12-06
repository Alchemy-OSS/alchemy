import { describe, expect, test } from "bun:test";

import { emailKey, hashForKey } from "./idempotency";
import {
	createEmailProvider,
	type EmailLogger,
	type EmailProviderOptions,
	emailProviderFromEnv,
	type OutgoingEmail,
	USESEND_DEFAULT_URL,
} from "./provider";
import { backoffMs, MAX_BACKOFF_MS, retryAfterMs } from "./retry";

const HASHED_KEY = /^alchemy-email-v1:[0-9a-f]{64}$/;
const KEY = "us_live_9c4f1d2e8a7b6c5d4e3f2a1b";
const TO = "success@simulator.amazonses.com";
const LINK =
	"https://alchemy.titan.tf/reset-password?token=tok_5f8e2d1c9b7a6e4d";
const CODE = "482913";
const EMAIL: OutgoingEmail = {
	html: `<p>Your code is ${CODE}. <a href="${LINK}">Reset</a></p>`,
	idempotencyKey: emailKey("reset", "user_1", hashForKey(LINK)),
	subject: "Reset your Alchemy password",
	template: "password-reset",
	text: `Your code is ${CODE}. ${LINK}`,
	to: TO,
};

interface Call {
	body: Record<string, unknown>;
	headers: Record<string, string>;
	url: string;
}

/** A fake fetch answering with `replies` in turn (the last one repeats). */
function fakeFetch(replies: (() => Response | Promise<Response>)[]) {
	const calls: Call[] = [];
	const impl = (url: string, init: RequestInit) => {
		calls.push({
			body: JSON.parse(String(init.body)),
			headers: init.headers as Record<string, string>,
			url: String(url),
		});
		const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
		return Promise.resolve(
			reply ? reply() : new Response(null, { status: 500 })
		);
	};
	return { calls, fetch: impl as unknown as typeof fetch };
}

function recordingLogger() {
	const lines: string[] = [];
	const logger: EmailLogger = {
		info: (message, fields) =>
			lines.push(`${message} ${JSON.stringify(fields)}`),
		warn: (message, fields) =>
			lines.push(`${message} ${JSON.stringify(fields)}`),
	};
	return { lines, logger };
}

function provider(
	fetchImpl: typeof fetch,
	overrides: Partial<EmailProviderOptions> = {}
) {
	const waits: number[] = [];
	const log = recordingLogger();
	const instance = createEmailProvider({
		apiKey: KEY,
		fetch: fetchImpl,
		from: "Alchemy <no-reply@titan.tf>",
		logger: log.logger,
		random: () => 0,
		sleep: (ms) => {
			waits.push(ms);
			return Promise.resolve();
		},
		...overrides,
	});
	return { instance, lines: log.lines, waits };
}

const accepted = () =>
	new Response(JSON.stringify({ emailId: "em_123" }), { status: 200 });

function expectNoSecrets(lines: readonly string[]) {
	const joined = lines.join("\n");
	for (const secret of [KEY, TO, LINK, CODE, "tok_5f8e2d1c9b7a6e4d"]) {
		expect(joined).not.toContain(secret);
	}
}

describe("createEmailProvider", () => {
	test("sends once to useSend with key, idempotency key, reply-to, HTML and text", async () => {
		const { calls, fetch } = fakeFetch([accepted]);
		const { instance } = provider(fetch, { replyTo: "support@titan.tf" });
		expect(await instance.send(EMAIL)).toEqual({ id: "em_123", ok: true });
		expect(calls).toHaveLength(1);
		const [call] = calls;
		expect(call?.url).toBe(`${USESEND_DEFAULT_URL}/api/v1/emails`);
		expect(call?.headers.Authorization).toBe(`Bearer ${KEY}`);
		const idempotency = call?.headers["Idempotency-Key"] ?? "";
		expect(idempotency).toMatch(HASHED_KEY);
		expect(idempotency).not.toContain("user_1");
		expect(call?.body).toEqual({
			from: "Alchemy <no-reply@titan.tf>",
			html: EMAIL.html,
			replyTo: "support@titan.tf",
			subject: EMAIL.subject,
			text: EMAIL.text,
			to: [TO],
		});
	});

	test("the same caller key gives the same header on every send", async () => {
		const { calls, fetch } = fakeFetch([accepted]);
		const { instance } = provider(fetch);
		await instance.send(EMAIL);
		await instance.send(EMAIL);
		expect(calls[0]?.headers["Idempotency-Key"]).toBe(
			calls[1]?.headers["Idempotency-Key"] ?? ""
		);
	});

	test("USESEND_URL replaces the default origin; Resend takes reply_to", async () => {
		const usesend = fakeFetch([accepted]);
		await provider(usesend.fetch, {
			url: "https://send.example.org/",
		}).instance.send(EMAIL);
		expect(usesend.calls[0]?.url).toBe(
			"https://send.example.org/api/v1/emails"
		);
		const resend = fakeFetch([accepted]);
		await provider(resend.fetch, {
			provider: "resend",
			replyTo: "support@titan.tf",
		}).instance.send(EMAIL);
		expect(resend.calls[0]?.url).toBe("https://api.resend.com/emails");
		expect(resend.calls[0]?.body.reply_to).toBe("support@titan.tf");
	});

	test("a 503 is tried again with the same idempotency key", async () => {
		const { calls, fetch } = fakeFetch([
			() => new Response("unavailable", { status: 503 }),
			accepted,
		]);
		const { instance, waits } = provider(fetch);
		expect((await instance.send(EMAIL)).ok).toBe(true);
		expect(calls).toHaveLength(2);
		expect(calls[0]?.headers["Idempotency-Key"]).toBe(
			calls[1]?.headers["Idempotency-Key"] ?? ""
		);
		expect(waits).toEqual([500]);
	});

	test("three failed tries give up as unavailable", async () => {
		const { calls, fetch } = fakeFetch([
			() => new Response("bad gateway", { status: 502 }),
		]);
		const { instance, waits } = provider(fetch);
		expect(await instance.send(EMAIL)).toEqual({
			ok: false,
			reason: "unavailable",
			status: 502,
		});
		expect(calls).toHaveLength(3);
		expect(waits).toEqual([500, 1000]);
	});

	test("a 429 waits as long as Retry-After says", async () => {
		const { calls, fetch } = fakeFetch([
			() =>
				new Response("slow down", {
					headers: { "Retry-After": "2" },
					status: 429,
				}),
			accepted,
		]);
		const { instance, waits } = provider(fetch);
		expect((await instance.send(EMAIL)).ok).toBe(true);
		expect(calls).toHaveLength(2);
		expect(waits).toEqual([2000]);
	});

	test("a 400 is final", async () => {
		const { calls, fetch } = fakeFetch([
			() =>
				new Response(JSON.stringify({ error: "bad body" }), { status: 400 }),
		]);
		const { instance, waits } = provider(fetch);
		expect(await instance.send(EMAIL)).toEqual({
			ok: false,
			reason: "rejected",
			status: 400,
		});
		expect(calls).toHaveLength(1);
		expect(waits).toEqual([]);
	});

	test("a 403 (sender outside the key's domain) is final", async () => {
		const { calls, fetch } = fakeFetch([
			() => new Response("domain not allowed", { status: 403 }),
		]);
		const { instance } = provider(fetch);
		expect((await instance.send(EMAIL)).ok).toBe(false);
		expect(calls).toHaveLength(1);
	});

	test("a network error is tried again", async () => {
		let calls = 0;
		const flaky = (() => {
			calls += 1;
			return calls === 1
				? Promise.reject(new TypeError("fetch failed: ECONNRESET"))
				: Promise.resolve(accepted());
		}) as unknown as typeof fetch;
		const { instance, lines } = provider(flaky);
		expect((await instance.send(EMAIL)).ok).toBe(true);
		expect(calls).toBe(2);
		expect(lines.join("\n")).toContain("ECONNRESET");
	});

	test("a request past the deadline times out and is not repeated", async () => {
		let calls = 0;
		const hanging = ((_url: string, init: RequestInit) => {
			calls += 1;
			return new Promise((_resolve, reject) => {
				init.signal?.addEventListener("abort", () =>
					reject(init.signal?.reason)
				);
			});
		}) as unknown as typeof fetch;
		const { instance, lines } = provider(hanging, { timeoutMs: 20 });
		expect(await instance.send(EMAIL)).toEqual({
			ok: false,
			reason: "timeout",
		});
		expect(calls).toBe(1);
		expect(lines.join("\n")).toContain("email send timed out");
	});

	test("without a key it logs one redacted line and does not throw", async () => {
		const { calls, fetch } = fakeFetch([accepted]);
		const { instance, lines } = provider(fetch, { apiKey: null });
		expect(instance.configured).toBe(false);
		expect(await instance.send(EMAIL)).toEqual({
			ok: false,
			reason: "not_configured",
		});
		expect(calls).toHaveLength(0);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("password-reset");
		expect(lines[0]).toContain("simulator.amazonses.com");
		expectNoSecrets(lines);
	});

	test("refusals and failures never log the key, the address, links or codes", async () => {
		const echo = () =>
			new Response(
				JSON.stringify({
					error: `Rejected ${TO} for ${LINK} with code ${CODE} key ${KEY}`,
				}),
				{ status: 422 }
			);
		const refused = provider(fakeFetch([echo]).fetch);
		await refused.instance.send(EMAIL);
		const thrown = provider((() =>
			Promise.reject(
				new Error(`connect failed ${LINK} ${TO}`)
			)) as unknown as typeof fetch);
		await thrown.instance.send(EMAIL);
		const lines = [...refused.lines, ...thrown.lines];
		expect(lines.length).toBeGreaterThan(1);
		expect(lines.join("\n")).toContain("simulator.amazonses.com");
		expectNoSecrets(lines);
	});

	test("reads USESEND_API_KEY, USESEND_URL, EMAIL_FROM and EMAIL_REPLY_TO", async () => {
		const { calls, fetch } = fakeFetch([accepted]);
		const instance = emailProviderFromEnv(
			{
				EMAIL_FROM: "Alchemy <no-reply@titan.tf>",
				EMAIL_REPLY_TO: "support@titan.tf",
				USESEND_API_KEY: KEY,
				USESEND_URL: "https://send.amajor.ai",
			},
			{ fetch, logger: recordingLogger().logger }
		);
		expect(instance.configured).toBe(true);
		await instance.send(EMAIL);
		expect(calls[0]?.url).toBe("https://send.amajor.ai/api/v1/emails");
		expect(calls[0]?.body.replyTo).toBe("support@titan.tf");
	});
});

describe("retry timing", () => {
	test("backoff grows, has jitter and is capped", () => {
		expect(backoffMs(1, null, () => 0)).toBe(500);
		expect(backoffMs(2, null, () => 0)).toBe(1000);
		expect(backoffMs(1, null, () => 1)).toBe(750);
		expect(backoffMs(9, null, () => 1)).toBe(MAX_BACKOFF_MS);
		expect(backoffMs(1, 60_000, () => 0)).toBe(MAX_BACKOFF_MS);
	});

	test("Retry-After is read as seconds or as a date", () => {
		const now = Date.parse("2026-12-06T06:00:00Z");
		expect(retryAfterMs("3", now)).toBe(3000);
		expect(retryAfterMs("Sun, 06 Dec 2026 06:00:02 GMT", now)).toBe(2000);
		expect(retryAfterMs(null, now)).toBeNull();
		expect(retryAfterMs("soon", now)).toBeNull();
	});
});
