/**
 * The start line of an egg: what is split into launch arguments and what
 * is never mapped (shell syntax), through `splitStartup` and the import.
 */
import { describe, expect, test } from "bun:test";

import {
	eggWithVariable,
	imported,
	notes,
	variable,
	withStartup,
} from "./egg-fixtures.test-helper";
import { splitStartup } from "./egg-startup";

describe("the start line", () => {
	test("plain words, quotes and both placeholder forms are split", () => {
		// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
		expect(splitStartup("./a -x \"{{B}}\" ${C} -d='e' f")).toEqual({
			args: ["./a", "-x", "{{B}}", "{{C}}", "-d=e", "f"],
			ok: true,
		});
		expect(splitStartup("  ./a   -b\t-c  ")).toEqual({
			args: ["./a", "-b", "-c"],
			ok: true,
		});
	});

	test("the panel's own placeholders become ours", () => {
		expect(
			splitStartup("./a {{SERVER_PORT}} {{SERVER_IP}} -m={{SERVER_MEMORY}}")
		).toEqual({
			args: ["./a", "{{PORT_game}}", "0.0.0.0", "-m={{MEMORY_MB}}"],
			ok: true,
		});
	});

	test("shell syntax is never mapped", () => {
		const lines = [
			"./a && ./b",
			"./a; ./b",
			"./a | sed -u s/x/y/",
			"./a > log.txt",
			"./a 2>&1",
			"./a $(id)",
			"./a `id`",
			"./a $HOME",
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
			"./a ${HOME:-x}",
			"./a $((1+2))",
			"./a & wait",
			'./a -name "My Server"',
			"./a *",
			"./a ~/x",
			"./a \\n",
			"./a {{B",
			'./a "unclosed',
			'./a "it\'s"',
			'./a ""',
			"export X=1; ./a",
			"./a {b,c}",
		];
		for (const line of lines) {
			expect(splitStartup(line).ok).toBe(false);
			const result = imported(withStartup(line));
			expect((result.draft.runtime as { launch: string[] }).launch).toEqual([]);
			expect(result.checkByHand.join("\n")).toContain(
				"write runtime.launch by hand"
			);
			// Nothing of an unmapped line reaches the draft.
			expect(JSON.stringify(result.draft)).not.toContain("./a");
		}
	});

	test("a start line that does not begin with a program in the folder is flagged", () => {
		expect(notes(withStartup("java -jar server.jar"))).toContain(
			"does not begin with a program"
		);
		expect(notes(withStartup("./server {{NOPE}}"))).toContain(
			"{{NOPE}} in the start line is not a variable"
		);
	});

	test("a port variable is flagged", () => {
		const raw = eggWithVariable(
			"./server -queryport {{QUERY_PORT}}",
			variable("QUERY_PORT", "27016", "required|numeric")
		);
		expect(notes(raw)).toContain("QUERY_PORT looks like a port");
	});
});
