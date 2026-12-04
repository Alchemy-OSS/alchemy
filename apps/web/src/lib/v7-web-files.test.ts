/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "./api-request";
import {
	editorLine,
	editorReturnDir,
	FILE_SEARCH_OUTDATED_MESSAGE,
	type FileSearchMode,
	fileSearchErrorMessage,
	fileSearchRequest,
	groupSearchMatches,
	highlightSegments,
	rememberFileSearch,
	restoredFileSearch,
	searchResultHref,
} from "./panel/file-search";
import { filesHref, parseLineParam } from "./panel/paths";
import { BASE } from "./v7-web-fixtures";

describe("file search", () => {
	test("request: debounced names need 2 chars, Enter searches contents", () => {
		expect(fileSearchRequest("", " ", "name", false)).toBeNull();
		expect(fileSearchRequest("", "a", "name", false)).toBeNull();
		expect(fileSearchRequest("", "a", "content", true)).toEqual({
			caseSensitive: true,
			content: "a",
			root: "/",
		});
		expect(fileSearchRequest("world/", "server", "name", true)).toEqual({
			caseSensitive: false,
			name: "server",
			root: "/world",
		});
	});

	test("results group per file with lines in order (leading slash stripped)", () => {
		const groups = groupSearchMatches([
			{ line: 9, path: "/config/a.yml", preview: "later", size: 10 },
			{ line: 2, path: "/config/a.yml", preview: "early", size: 10 },
			{ path: "/server.properties", size: 5 },
		]);
		expect(groups).toEqual([
			{
				lines: [
					{ line: 2, preview: "early" },
					{ line: 9, preview: "later" },
				],
				path: "config/a.yml",
				size: 10,
			},
			{ lines: [], path: "server.properties", size: 5 },
		]);
	});

	test("result -> editor jump", () => {
		const href = searchResultHref(`${BASE}/files`, "/config/a.yml", 42);
		expect(href).toBe(`${BASE}/files?path=config&edit=config%2Fa.yml&line=42`);
		const url = new URL(href, "https://app.test");
		expect(parseLineParam(url.searchParams.get("line"))).toBe(42);
		expect(searchResultHref(`${BASE}/files`, "/server.properties")).toBe(
			`${BASE}/files?edit=server.properties`
		);
		expect(filesHref("/f", { line: 3, path: "x" })).toBe("/f?path=x");
		expect(parseLineParam("0")).toBeNull();
		expect(parseLineParam("abc")).toBeNull();
		expect(parseLineParam(null)).toBeNull();
		expect(editorLine(42, 10)).toBe(10);
		expect(editorLine(3, 10)).toBe(3);
		expect(editorLine(null, 10)).toBeNull();
		expect(editorLine(3, 0)).toBeNull();
	});

	test("errors: outdated agent message", () => {
		expect(
			fileSearchErrorMessage(
				new ApiRequestError(409, "agent_outdated", "Agent too old")
			)
		).toBe(FILE_SEARCH_OUTDATED_MESSAGE);
		expect(FILE_SEARCH_OUTDATED_MESSAGE).toBe(
			"Search isn't available until the server is updated"
		);
		expect(
			fileSearchErrorMessage(new ApiRequestError(500, "internal", "boom"))
		).toBe("boom");
	});

	test("highlight segments", () => {
		expect(highlightSegments("Level-Name=world", "name")).toEqual([
			{ match: false, text: "Level-" },
			{ match: true, text: "Name" },
			{ match: false, text: "=world" },
		]);
		expect(highlightSegments("abc", "B", true)).toEqual([
			{ match: false, text: "abc" },
		]);
		expect(highlightSegments("abc", "")).toEqual([
			{ match: false, text: "abc" },
		]);
	});
});

describe("file search survives opening a result", () => {
	interface State {
		caseSensitive: boolean;
		mode: FileSearchMode;
		text: string;
	}
	const EMPTY: State = { caseSensitive: false, mode: "name", text: "" };
	const search: State = {
		caseSensitive: false,
		mode: "content",
		text: "max-players",
	};

	test("a search round-trips through the editor", () => {
		const last = rememberFileSearch("", search);
		expect(last).toEqual({ dir: "", state: search });
		// Opening config/server.properties at line 12 from the results, then
		// closing: back to the searched folder, with the search restored.
		const back = editorReturnDir(last, "config/server.properties", "config");
		expect(back).toBe("");
		expect(restoredFileSearch(last, back, EMPTY)).toBe(search);
	});

	test("a cleared search or another folder starts empty", () => {
		expect(rememberFileSearch("", { ...search, text: "  " })).toBeNull();
		const last = rememberFileSearch("plugins", search);
		expect(restoredFileSearch(last, "config", EMPTY)).toBe(EMPTY);
		expect(restoredFileSearch(null, "plugins", EMPTY)).toBe(EMPTY);
		// Without a search, the editor returns to the file's own folder.
		expect(editorReturnDir(null, "config/server.properties", "x")).toBe(
			"config"
		);
		expect(editorReturnDir(null, null, "x")).toBe("x");
	});
});
