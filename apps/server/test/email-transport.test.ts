import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { log } from "evlog";

import { parseEmailConfig } from "../src/config-email";
import { resetServerBrand } from "../src/lib/brand";
import {
	createEmailTransport,
	createUseSendTransport,
	type EmailMessage,
	type EmailTransportConfig,
	USESEND_DEFAULT_URL,
} from "../src/lib/email";

interface SentRequest {
	body: Record<string, unknown>;
	headers: Record<string, string>;
	method: string | undefined;
	url: string;
}

const MESSAGE: EmailMessage = {
	html: "<p>Verify</p>",
	subject: "Verify your email address for Alchemy",
	text: "Verify",
	to: "player@example.com",
};
const FROM = "Alchemy <no-reply@example.com>";
const KEY = "us_secret_key_value";

/** A mocked `fetch` that records each request and answers with `reply`. */
function mockFetch(reply: () => Response | Promise<Response>) {
	const requests: SentRequest[] = [];
	const fetchImpl = ((url: string, init: RequestInit) => {
		requests.push({
			body: JSON.parse(String(init.body)),
			headers: init.headers as Record<string, string>,
			method: init.method,
			url: String(url),
		});
		return Promise.resolve(reply());
	}) as unknown as typeof fetch;
	return { fetchImpl, requests };
}

const ok = () =>
	new Response(JSON.stringify({ emailId: "em_1" }), { status: 200 });

const config = (
	overrides: Partial<EmailTransportConfig>
): EmailTransportConfig => ({
	e2e: { mailSinkUrl: null },
	emailFrom: FROM,
	resendApiKey: null,
	useSendApiKey: null,
	useSendUrl: null,
	...overrides,
});

/** Everything the email logger hands to evlog while `run` is pending. */
async function captureLogs(run: () => Promise<unknown>): Promise<string> {
	const levels = ["debug", "error", "info", "warn"] as const;
	const spies = levels.map((level) =>
		spyOn(log, level).mockImplementation((() => undefined) as never)
	);
	try {
		await run();
		return spies
			.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call)))
			.join("\n");
	} finally {
		for (const spy of spies) {
			spy.mockRestore();
		}
	}
}

afterEach(() => resetServerBrand());

describe("useSend transport", () => {
	test("POSTs the Resend-shaped body to <USESEND_URL>/api/v1/emails", async () => {
		const { fetchImpl, requests } = mockFetch(ok);
		const transport = createUseSendTransport(
			KEY,
			"https://send.example.com/",
			FROM,
			fetchImpl
		);
		expect(await transport?.send(MESSAGE)).toBe(true);
		expect(requests).toHaveLength(1);
		const [request] = requests;
		expect(request?.url).toBe("https://send.example.com/api/v1/emails");
		expect(request?.method).toBe("POST");
		expect(request?.headers.Authorization).toBe(`Bearer ${KEY}`);
		expect(request?.headers["Content-Type"]).toBe("application/json");
		expect(request?.body).toEqual({
			from: FROM,
			html: MESSAGE.html,
			subject: MESSAGE.subject,
			text: MESSAGE.text,
			to: [MESSAGE.to],
		});
	});

	test("without USESEND_URL it uses useSend's hosted API", async () => {
		const { fetchImpl, requests } = mockFetch(ok);
		await createUseSendTransport(KEY, null, FROM, fetchImpl)?.send(MESSAGE);
		expect(requests[0]?.url).toBe(`${USESEND_DEFAULT_URL}/api/v1/emails`);
	});

	test("is off without a key or a sender", () => {
		const { fetchImpl } = mockFetch(ok);
		expect(createUseSendTransport(null, null, FROM, fetchImpl)).toBeNull();
		expect(createUseSendTransport(KEY, null, null, fetchImpl)).toBeNull();
	});

	test("a refused send returns false and never logs the key", async () => {
		const { fetchImpl } = mockFetch(
			() =>
				new Response(JSON.stringify({ error: "Domain not verified" }), {
					status: 403,
				})
		);
		const transport = createUseSendTransport(KEY, null, FROM, fetchImpl);
		let sent: boolean | undefined;
		const logs = await captureLogs(async () => {
			sent = await transport?.send(MESSAGE);
		});
		expect(sent).toBe(false);
		expect(logs).toContain("usesend rejected email");
		expect(logs).not.toContain(KEY);
	});

	test("a network failure returns false and never logs the key", async () => {
		const fetchImpl = (() =>
			Promise.reject(
				new Error("connect ECONNREFUSED")
			)) as unknown as typeof fetch;
		const transport = createUseSendTransport(KEY, null, FROM, fetchImpl);
		let sent: boolean | undefined;
		const logs = await captureLogs(async () => {
			sent = await transport?.send(MESSAGE);
		});
		expect(sent).toBe(false);
		expect(logs).toContain("ECONNREFUSED");
		expect(logs).not.toContain(KEY);
	});
});

describe("transport selection", () => {
	test("useSend wins when USESEND_API_KEY and EMAIL_FROM are set", async () => {
		const { fetchImpl, requests } = mockFetch(ok);
		const transport = createEmailTransport(
			config({
				resendApiKey: "re_key",
				useSendApiKey: KEY,
				useSendUrl: "https://send.example.com",
			}),
			fetchImpl
		);
		await transport?.send(MESSAGE);
		expect(requests[0]?.url).toBe("https://send.example.com/api/v1/emails");
		expect(requests[0]?.headers.Authorization).toBe(`Bearer ${KEY}`);
	});

	test("Resend is used when only RESEND_API_KEY is set", async () => {
		const { fetchImpl, requests } = mockFetch(ok);
		const transport = createEmailTransport(
			config({ resendApiKey: "re_key" }),
			fetchImpl
		);
		await transport?.send(MESSAGE);
		expect(requests[0]?.url).toBe("https://api.resend.com/emails");
		expect(requests[0]?.headers.Authorization).toBe("Bearer re_key");
	});

	test("no key, or no sender, leaves the dev log fallback (null)", () => {
		const { fetchImpl } = mockFetch(ok);
		expect(createEmailTransport(config({}), fetchImpl)).toBeNull();
		expect(
			createEmailTransport(
				config({ emailFrom: null, resendApiKey: "re_key", useSendApiKey: KEY }),
				fetchImpl
			)
		).toBeNull();
	});

	test("the e2e mail sink still wins over every provider", async () => {
		const { fetchImpl, requests } = mockFetch(() => new Response("{}"));
		const transport = createEmailTransport(
			config({
				e2e: { mailSinkUrl: "http://127.0.0.1:9999/mail" },
				useSendApiKey: KEY,
			}),
			fetchImpl
		);
		await transport?.send(MESSAGE);
		expect(requests[0]?.url).toBe("http://127.0.0.1:9999/mail");
		expect(requests[0]?.headers.Authorization).toBeUndefined();
	});
});

describe("email config", () => {
	test("reads USESEND_API_KEY, USESEND_URL, RESEND_API_KEY and EMAIL_FROM", () => {
		expect(
			parseEmailConfig({
				EMAIL_FROM: " Alchemy <no-reply@example.com> ",
				RESEND_API_KEY: "",
				USESEND_API_KEY: "us_key",
				USESEND_URL: "https://send.example.com",
			})
		).toEqual({
			emailFrom: "Alchemy <no-reply@example.com>",
			resendApiKey: null,
			useSendApiKey: "us_key",
			useSendUrl: "https://send.example.com",
		});
		expect(parseEmailConfig({}).useSendApiKey).toBeNull();
	});
});
