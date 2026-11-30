/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { SourcePlugin } from "@alchemy/shared/source-mods";

import {
	checkPluginFiles,
	type PluginFileCandidate,
	pluginUploadBlock,
	pluginUploadBlockText,
} from "./plugin-upload";

const MAX = 1000;

function file(name: string, size = 10, relativeDir = ""): PluginFileCandidate {
	return { name, relativeDir, size };
}

function plugin(name: string, disabled = false): SourcePlugin {
	return {
		disabled,
		modifiedAt: 0,
		name,
		path: `tf/addons/sourcemod/plugins/${disabled ? "disabled/" : ""}${name}`,
		sizeBytes: 10,
	};
}

function check(files: PluginFileCandidate[], plugins: SourcePlugin[] = []) {
	return checkPluginFiles(files, { maxBytes: MAX, plugins });
}

function refusedNames(files: PluginFileCandidate[], plugins?: SourcePlugin[]) {
	return check(files, plugins).refused.map((r) => r.name);
}

describe("pluginUploadBlock", () => {
	test("offers the upload when SourceMod is installed and files may change", () => {
		expect(
			pluginUploadBlock({
				canWriteFiles: true,
				framework: "sourcemod",
				frameworkInstalled: true,
			})
		).toBeNull();
	});

	test("asks for the framework first when it is not installed", () => {
		const block = pluginUploadBlock({
			canWriteFiles: true,
			framework: "sourcemod",
			frameworkInstalled: false,
		});
		expect(block).toBe("framework-missing");
		expect(pluginUploadBlockText("framework-missing", "sourcemod")).toBe(
			"Install SourceMod first"
		);
	});

	test("framework missing wins over a missing permission", () => {
		expect(
			pluginUploadBlock({
				canWriteFiles: false,
				framework: "sourcemod",
				frameworkInstalled: false,
			})
		).toBe("framework-missing");
	});

	test("blocks a person without the file change permission", () => {
		expect(
			pluginUploadBlock({
				canWriteFiles: false,
				framework: "sourcemod",
				frameworkInstalled: true,
			})
		).toBe("no-permission");
	});

	test("CounterStrikeSharp plugins are folders, so the control is not offered", () => {
		expect(
			pluginUploadBlock({
				canWriteFiles: true,
				framework: "counterstrikesharp",
				frameworkInstalled: true,
			})
		).toBe("folders");
		expect(pluginUploadBlockText("folders", "counterstrikesharp")).toContain(
			"CounterStrikeSharp plugins are folders"
		);
	});
});

describe("checkPluginFiles", () => {
	test("accepts new .smx files", () => {
		const result = check([file("advertisements.smx"), file("nextmap.smx")]);
		expect(result.accepted.map((f) => f.name)).toEqual([
			"advertisements.smx",
			"nextmap.smx",
		]);
		expect(result.refused).toEqual([]);
		expect(result.replacing).toEqual([]);
	});

	test("refuses other file types with a reason that says what to do", () => {
		const result = check([
			file("plugin.sp"),
			file("plugin.zip"),
			file("readme.txt"),
		]);
		expect(result.accepted).toEqual([]);
		expect(result.refused.map((r) => r.name)).toEqual([
			"plugin.sp",
			"plugin.zip",
			"readme.txt",
		]);
		expect(result.refused[0]?.reason).toContain("compiled .smx");
		expect(result.refused[1]?.reason).toContain("Unpack it");
		expect(result.refused[2]?.reason).toContain(".smx files");
	});

	test("refuses names the plugin list would not show", () => {
		expect(
			refusedNames([
				file("Plugin.SMX"),
				file("my plugin.smx"),
				file(".hidden.smx"),
				file(`${"a".repeat(121)}.smx`),
			])
		).toEqual([
			"Plugin.SMX",
			"my plugin.smx",
			".hidden.smx",
			`${"a".repeat(121)}.smx`,
		]);
		expect(check([file("Plugin.SMX")]).refused[0]?.reason).toContain(
			"small letters"
		);
	});

	test("refuses files over the upload limit and empty files", () => {
		const result = check([
			file("big.smx", MAX + 1),
			file("edge.smx", MAX),
			file("empty.smx", 0),
		]);
		expect(result.accepted.map((f) => f.name)).toEqual(["edge.smx"]);
		expect(result.refused.map((r) => r.name)).toEqual(["big.smx", "empty.smx"]);
		expect(result.refused[0]?.reason).toContain("upload limit");
		expect(result.refused[1]?.reason).toBe("The file is empty.");
	});

	test("asks before replacing a plugin that is already there", () => {
		const result = check(
			[file("nextmap.smx"), file("new.smx")],
			[plugin("nextmap.smx")]
		);
		expect(result.replacing.map((f) => f.name)).toEqual(["nextmap.smx"]);
		expect(result.accepted.map((f) => f.name)).toEqual(["new.smx"]);
	});

	test("names differ by letter case on the server, so they are not duplicates", () => {
		const result = check([file("NextMap.smx")], [plugin("nextmap.smx")]);
		expect(result.accepted.map((f) => f.name)).toEqual(["NextMap.smx"]);
		expect(result.replacing).toEqual([]);
	});

	test("refuses a file with the name of a switched off plugin", () => {
		const result = check([file("nextmap.smx")], [plugin("nextmap.smx", true)]);
		expect(result.accepted).toEqual([]);
		expect(result.replacing).toEqual([]);
		expect(result.refused[0]?.reason).toContain("switched off");
	});

	test("uploads a file picked twice only once", () => {
		const result = check([file("a.smx"), file("a.smx")]);
		expect(result.accepted).toHaveLength(1);
		expect(result.refused).toEqual([
			{ name: "a.smx", reason: "Picked twice. It is uploaded once." },
		]);
	});

	test("refuses a dropped folder once, not once per file inside it", () => {
		const result = check([
			file("one.smx", 10, "pack"),
			file("two.smx", 10, "pack/sub"),
			file("loose.smx"),
		]);
		expect(result.accepted.map((f) => f.name)).toEqual(["loose.smx"]);
		expect(result.refused.map((r) => r.name)).toEqual(["pack/"]);
	});

	test("keeps the caller's own file objects", () => {
		const picked = { ...file("a.smx"), extra: 1 };
		expect(check([picked]).accepted[0]).toBe(picked);
	});
});
