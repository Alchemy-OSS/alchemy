/**
 * Security audit 2026-11-27, item 4: secret redaction runs in linear time
 * (one large file froze the API) and its results are unchanged.
 */
import { describe, expect, test } from "bun:test";

import {
	REDACTED,
	redactSecrets,
	restoreRedacted,
	scrubValues,
	truncateForRedaction,
} from "../src/lib/redact";

/**
 * The pattern `redactSecrets` used before (quadratic on long keys and on
 * runs of blank lines). Kept here as the reference for the results; only
 * ever run on short inputs.
 */
const REFERENCE =
	/^(\s*["']?[\w.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|setsteamaccount)[\w.-]*["']?(?:\s*[=:]\s*|\s+(?![=:])))\S.*$/gim;
const REFERENCE_KEY = /^\s*["']?([\w.-]+)/;

const referenceRedact = (content: string): string =>
	content.replace(REFERENCE, `$1${REDACTED}`);

const referenceKey = (prefix: string): string =>
	REFERENCE_KEY.exec(prefix)?.[1]?.toLowerCase() ?? prefix.trim();

const referenceRestore = (next: string, original: string): string => {
	const originals = new Map<string, string>();
	for (const match of original.matchAll(REFERENCE)) {
		originals.set(referenceKey(match[1] ?? ""), match[0]);
	}
	return next.replace(REFERENCE, (line, prefix: string) => {
		if (!line.trimEnd().endsWith(REDACTED)) {
			return line;
		}
		return originals.get(referenceKey(prefix)) ?? line;
	});
};

const MIB = 1024 * 1024;
/** Generous for CI; the old pattern needed minutes to hours on these inputs. */
const BUDGET_MS = 2000;
const LINE_SEPARATOR = String.fromCharCode(0x20_28);
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

const elapsedMs = (run: () => unknown): number => {
	const start = performance.now();
	run();
	return performance.now() - start;
};

/** Deterministic generator (Park-Miller), so a failure can be replayed. */
const generator = (seed: number): ((limit: number) => number) => {
	let state = seed;
	return (limit) => {
		state = (state * 48_271) % 2_147_483_647;
		return state % limit;
	};
};

const ATOMS = [
	"password",
	"Passwd",
	"token",
	"api_key",
	"API-KEY",
	"secret",
	"private_key",
	"setsteamaccount",
	"a",
	"x9",
	".",
	"-",
	"_",
	" ",
	" ",
	"\t",
	"\n",
	"\n",
	"\r\n",
	"\r",
	LINE_SEPARATOR,
	NO_BREAK_SPACE,
	"=",
	":",
	'"',
	"'",
	"#",
	"é",
	REDACTED,
];

const randomText = (next: (limit: number) => number): string => {
	let text = "";
	const length = 1 + next(14);
	for (let index = 0; index < length; index += 1) {
		text += ATOMS[next(ATOMS.length)];
	}
	return text;
};

describe("redactSecrets results are unchanged", () => {
	test("config files", () => {
		const cases: [string, string][] = [
			[
				"motd=Hello\nrcon.password=hunter2\napi_token: abc\nserver-port=25565",
				"motd=Hello\nrcon.password=[redacted]\napi_token: [redacted]\nserver-port=25565",
			],
			[
				'hostname "My server"\nrcon_password "Abc123secret"\nsv_password x\nsv_setsteamaccount TOKEN123\npassword =',
				'hostname "My server"\nrcon_password [redacted]\nsv_password [redacted]\nsv_setsteamaccount [redacted]\npassword =',
			],
			// Windows line endings stay in place.
			[
				"a=1\r\nRCON_PASSWORD = x y z\r\nb=2\r\n",
				"a=1\r\nRCON_PASSWORD = [redacted]\r\nb=2\r\n",
			],
			// Quoted keys (JSON, YAML) and indentation.
			[
				'{\n  "apiKey": "k-123",\n  "name": "x"\n}',
				'{\n  "apiKey": [redacted]\n  "name": "x"\n}',
			],
			// A value on the next line belongs to the key.
			[
				"db:\n  password:\n    hunter2\n  port: 1",
				"db:\n  password:\n    [redacted]\n  port: 1",
			],
			// The key must start the line; a comment or a sentence is left alone.
			["# password=abc", "# password=abc"],
			["set password=abc", "set password=abc"],
			["tokens", "tokens"],
			["password=", "password="],
			["", ""],
		];
		for (const [input, expected] of cases) {
			expect(redactSecrets(input)).toBe(expected);
			expect(referenceRedact(input)).toBe(expected);
		}
	});

	test("matches the previous pattern on generated inputs", () => {
		const next = generator(20_261_127);
		let withSecret = 0;
		for (let round = 0; round < 20_000; round += 1) {
			const text = randomText(next);
			const expected = referenceRedact(text);
			if (redactSecrets(text) !== expected) {
				throw new Error(`redactSecrets differs for ${JSON.stringify(text)}`);
			}
			if (expected !== text) {
				withSecret += 1;
			}
		}
		// The generator does produce secret lines.
		expect(withSecret).toBeGreaterThan(1000);
	});

	test("restoreRedacted matches the previous pattern on generated inputs", () => {
		const next = generator(4_711);
		for (let round = 0; round < 10_000; round += 1) {
			const original = randomText(next);
			const edited =
				round % 2 === 0 ? redactSecrets(original) : randomText(next);
			if (
				restoreRedacted(edited, original) !== referenceRestore(edited, original)
			) {
				throw new Error(
					`restoreRedacted differs for ${JSON.stringify([edited, original])}`
				);
			}
		}
	});

	test("restoreRedacted puts the real values back", () => {
		const original = "motd=Hello\nrcon.password=hunter2\napi_token: abc";
		const edited = redactSecrets(original).replace("motd=Hello", "motd=Hi");
		expect(restoreRedacted(edited, original)).toBe(
			"motd=Hi\nrcon.password=hunter2\napi_token: abc"
		);
		expect(restoreRedacted("rcon.password=newpass", original)).toBe(
			"rcon.password=newpass"
		);
		expect(restoreRedacted("unrelated", original)).toBe("unrelated");
	});
});

describe("redaction is linear", () => {
	const inputs: [string, string][] = [
		["one 5 MiB line without a separator", "a".repeat(5 * MIB)],
		["one 5 MiB key of repeated keywords", "password".repeat((5 * MIB) / 8)],
		["5 MiB of blank lines", "\n".repeat(5 * MIB)],
		["5 MiB of spaces", " ".repeat(5 * MIB)],
		["a keyword followed by 5 MiB of spaces", `token${" ".repeat(5 * MIB)}`],
		[
			"5 MiB of long keyword lines",
			`${"password".repeat(128)}\n`.repeat(5 * 1024),
		],
		["5 MiB of one-character lines", "a\n".repeat((5 * MIB) / 2)],
	];

	test.each(inputs)("redactSecrets: %s", (_name, input) => {
		let output = "";
		const elapsed = elapsedMs(() => {
			output = redactSecrets(input);
		});
		expect(elapsed).toBeLessThan(BUDGET_MS);
		// Nothing but values after a secret key is replaced.
		expect(output.length).toBeLessThanOrEqual(input.length);
	});

	test.each(inputs)("restoreRedacted: %s", (_name, input) => {
		const elapsed = elapsedMs(() => {
			restoreRedacted(`rcon.password=${REDACTED}\n`, input);
			restoreRedacted(input, "rcon.password=hunter2\n");
		});
		expect(elapsed).toBeLessThan(BUDGET_MS);
	});

	test("inputs without a secret are returned as they are", () => {
		const line = "a".repeat(5 * MIB);
		expect(redactSecrets(line)).toBe(line);
		const keywords = "password".repeat((5 * MIB) / 8);
		expect(redactSecrets(keywords)).toBe(keywords);
	});

	test("a secret after a huge line is still redacted", () => {
		const input = `${"a".repeat(MIB)}\nrcon.password=hunter2\n${"b".repeat(MIB)}`;
		const output = redactSecrets(input);
		expect(output).not.toContain("hunter2");
		expect(output).toBe(
			`${"a".repeat(MIB)}\nrcon.password=${REDACTED}\n${"b".repeat(MIB)}`
		);
	});

	test("a huge value is redacted whole", () => {
		const output = redactSecrets(`api_token=${"x".repeat(5 * MIB)}\nmotd=Hi`);
		expect(output).toBe(`api_token=${REDACTED}\nmotd=Hi`);
	});
});

describe("truncateForRedaction", () => {
	test("short text is returned as it is", () => {
		expect(truncateForRedaction("abc", 3)).toBe("abc");
		expect(truncateForRedaction("", 10, ["secret-value"])).toBe("");
	});

	test("cuts at the limit", () => {
		expect(truncateForRedaction("abcdef", 4)).toBe("abcd");
		expect(truncateForRedaction("abcdef", 4, ["zzzz"])).toBe("abcd");
		// A value that ends exactly at the cut, or starts at it, is not split.
		expect(truncateForRedaction("abSECRETcd", 8, ["SECRET"])).toBe("abSECRET");
		expect(truncateForRedaction("abcdSECRET", 4, ["SECRET"])).toBe("abcd");
	});

	test("never leaves the head of a secret value at the cut", () => {
		const secret = "hunter2-rcon";
		const text = `${"x".repeat(95)}${secret}${"y".repeat(50)}`;
		for (let max = 90; max <= 115; max += 1) {
			const head = truncateForRedaction(text, max, [secret]);
			expect(head.length).toBeLessThanOrEqual(max);
			const scrubbed = scrubValues(head, [secret]);
			// No part of the value survives the scrub.
			for (let size = 2; size <= secret.length; size += 1) {
				expect(scrubbed.endsWith(secret.slice(0, size))).toBe(false);
			}
			expect(scrubbed).not.toContain(secret);
		}
		// A second value that straddles the moved cut is left out too.
		expect(
			truncateForRedaction("aaTOKEN-ONEKEY-TWObb", 15, [
				"KEY-TWO",
				"TOKEN-ONEKEY",
			])
		).toBe("aa");
	});

	test("a cut value on a secret line is still redacted", () => {
		const text = `motd=Hi\nrcon.password=${"p".repeat(100)}\n`;
		const head = truncateForRedaction(text, 40);
		expect(redactSecrets(head)).toBe(`motd=Hi\nrcon.password=${REDACTED}`);
	});

	test("a 5 MiB file is cut before it is redacted", () => {
		const secret = "generated-rcon-password";
		const chat = `say ${secret}\n`.repeat(200_000);
		const content = `rcon.password=${secret}\n${chat}`;
		expect(content.length).toBeGreaterThan(5 * MIB);
		let output = "";
		const elapsed = elapsedMs(() => {
			const head = truncateForRedaction(content, 60_000, [secret]);
			output = scrubValues(redactSecrets(head), [secret]);
		});
		expect(elapsed).toBeLessThan(BUDGET_MS);
		expect(output).not.toContain(secret);
		expect(
			output.startsWith(`rcon.password=${REDACTED}\nsay ${REDACTED}\n`)
		).toBe(true);
		expect(output).not.toContain("generated-");
	});
});
