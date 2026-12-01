import { describe, expect, test } from "bun:test";
import { streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { meteredStreamOptions } from "../src/routes/ai";
import { createTestCredits, TEST_MODEL } from "./helpers/credits-fakes";

/**
 * The AI meter wired into the AI SDK's own `streamText` (the options the
 * AI routes pass), against a mock model: the callbacks it relies on are
 * really called, with the usage the provider reported.
 */

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart =
	StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

const ACCOUNT = "user-1";

const OPENING: StreamPart[] = [
	{ type: "stream-start", warnings: [] },
	{ id: "t", type: "text-start" },
	{ delta: "Half an answer", id: "t", type: "text-delta" },
];

const FINISH: StreamPart[] = [
	{ id: "t", type: "text-end" },
	{
		finishReason: { raw: "stop", unified: "stop" },
		type: "finish",
		usage: {
			inputTokens: {
				cacheRead: 0,
				cacheWrite: undefined,
				noCache: 1000,
				total: 1000,
			},
			outputTokens: { reasoning: 0, text: 500, total: 500 },
		},
	},
];

/** A model whose stream sends `parts`, then ends (or waits for an abort when `hang`). */
function mockModel(parts: StreamPart[], hang = false) {
	return new MockLanguageModelV4({
		doStream: ({ abortSignal }) => {
			const stream = new ReadableStream<StreamPart>({
				start(controller) {
					for (const part of parts) {
						controller.enqueue(part);
					}
					if (!hang) {
						controller.close();
						return;
					}
					abortSignal?.addEventListener("abort", () =>
						controller.error(abortSignal.reason)
					);
				},
			});
			return Promise.resolve({ stream });
		},
	});
}

/** The route's stream options, plus a promise that resolves once `hook` has settled the answer. */
function optionsSettledOn(
	options: ReturnType<typeof meteredStreamOptions>,
	hook: "onAbort" | "onEnd"
) {
	let settled: () => void = () => undefined;
	const done = new Promise<void>((resolve) => {
		settled = resolve;
	});
	const inner = options[hook];
	options[hook] = async () => {
		await inner();
		settled();
	};
	return { done, options };
}

async function fundedMeter() {
	const testCredits = createTestCredits();
	testCredits.polar?.grant(ACCOUNT, 100);
	const meter = await testCredits.credits.ai.begin({
		accountId: ACCOUNT,
		label: "AI assistant",
		model: TEST_MODEL,
		serverId: null,
	});
	return { ...testCredits, meter };
}

describe("AI meter inside streamText", () => {
	test("a finished answer is charged the usage the model reported", async () => {
		const { credits, dailySpend, meter } = await fundedMeter();
		const { done, options } = optionsSettledOn(
			meteredStreamOptions(meter, new AbortController().signal, 10),
			"onEnd"
		);
		const result = streamText({
			model: mockModel([...OPENING, ...FINISH]),
			prompt: "Why did my server crash?",
			...options,
		});
		await result.consumeStream();
		await done;
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0.6,
		});
		expect(dailySpend.days.get("2026-12-01")?.spentMicroUsd).toBe(3000);
	});

	test("a request that goes away mid-answer is aborted and charged the rest of the hold", async () => {
		const { credits, meter } = await fundedMeter();
		const request = new AbortController();
		const { done, options } = optionsSettledOn(
			meteredStreamOptions(meter, request.signal, 10),
			"onAbort"
		);
		const result = streamText({
			model: mockModel(OPENING, true),
			prompt: "Rewrite server.properties",
			...options,
		});
		try {
			for await (const text of result.textStream) {
				if (text) {
					request.abort();
				}
			}
		} catch {
			// The aborted stream may end with the abort reason.
		}
		await done;
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 10,
		});
	});

	test("a provider that fails before answering charges nothing", async () => {
		const { credits, dailySpend, meter } = await fundedMeter();
		const options = meteredStreamOptions(
			meter,
			new AbortController().signal,
			10
		);
		const result = streamText({
			maxRetries: 0,
			model: new MockLanguageModelV4({
				doStream: () => Promise.reject(new Error("provider down")),
			}),
			prompt: "Hello",
			...options,
		});
		await result.consumeStream().then(
			() => undefined,
			() => undefined
		);
		await meter.finish();
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0,
		});
		expect(dailySpend.days.get("2026-12-01")).toMatchObject({
			holds: [],
			spentMicroUsd: 0,
		});
	});
});
