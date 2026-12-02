import { describe, expect, test } from "bun:test";
import { AGENT_FEATURES } from "./agent-features";

import {
	BACKUP_EXCLUDE_MAX_PATTERNS,
	BACKUP_EXCLUDE_PRESET_IDS,
	BACKUP_EXCLUDE_PRESETS,
	BackupExcludeMatcher,
	BackupExcludeSettingsSchema,
	compileExcludePattern,
	DEFAULT_BACKUP_EXCLUDE_PRESETS,
	defaultBackupExclude,
	excludePatternMatches,
	excludePatternProblem,
	excludePatternTouchesWorld,
	isWorldDataPath,
	mergeBackupExclude,
	normalizeExcludePattern,
	parseExcludePatternLines,
} from "./backup-exclude";
import { RPC_METHOD_FEATURES, RpcMethods } from "./protocol";

const own = (...patterns: string[]) =>
	new BackupExcludeMatcher({ patterns, presets: [] });
const presets = (
	ids: (typeof BACKUP_EXCLUDE_PRESET_IDS)[number][],
	worldRoots: string[] = []
) => new BackupExcludeMatcher({ patterns: [], presets: ids }, { worldRoots });
const ALL_PRESETS = [...BACKUP_EXCLUDE_PRESET_IDS];

describe("pattern normalization and validation", () => {
	test("normalizes slashes and dots", () => {
		expect(normalizeExcludePattern("  logs/ ")).toBe("logs");
		expect(normalizeExcludePattern("./plugins//dynmap/")).toBe(
			"plugins/dynmap"
		);
		expect(normalizeExcludePattern("/cache/")).toBe("/cache");
		expect(normalizeExcludePattern("//a")).toBe("/a");
	});

	test.each([
		["", "empty"],
		["/", "empty"],
		["*", "everything"],
		["**", "everything"],
		["/*", "everything"],
		["**/*", "everything"],
		["!logs", "!"],
		["a\\b", "\\"],
		["../etc", ".."],
		["a/./b", "."],
		["a\u0000b", "control"],
		["x".repeat(201), "200"],
	])("refuses %p", (raw, hint) => {
		const problem = excludePatternProblem(normalizeExcludePattern(raw));
		expect(problem).not.toBeNull();
		expect(problem?.toLowerCase()).toContain(hint.toLowerCase());
	});

	test.each([
		"logs",
		"*.zip",
		"/plugins/dynmap/web/tiles",
		"**/cache",
		"backups/*.tar.gz",
		"world_old",
	])("accepts %p", (raw) => {
		expect(excludePatternProblem(normalizeExcludePattern(raw))).toBeNull();
	});

	test("settings schema dedupes, orders presets and caps own patterns", () => {
		const parsed = BackupExcludeSettingsSchema.parse({
			patterns: ["logs/", "logs", "*.zip"],
			presets: ["caches", "logs", "caches"],
		});
		expect(parsed).toEqual({
			patterns: ["logs", "*.zip"],
			presets: ["logs", "caches"],
		});
		expect(BackupExcludeSettingsSchema.parse({})).toEqual({
			patterns: [],
			presets: [],
		});
		const many = Array.from({ length: 51 }, (_, i) => `p${i}`);
		expect(
			BackupExcludeSettingsSchema.safeParse({ patterns: many }).success
		).toBe(false);
		expect(
			BackupExcludeSettingsSchema.safeParse({
				patterns: many.slice(0, BACKUP_EXCLUDE_MAX_PATTERNS),
			}).success
		).toBe(true);
		expect(
			BackupExcludeSettingsSchema.safeParse({ patterns: ["*"] }).success
		).toBe(false);
		expect(
			BackupExcludeSettingsSchema.safeParse({ presets: ["worlds"] }).success
		).toBe(false);
	});

	test("text box lines", () => {
		expect(
			parseExcludePatternLines("logs\r\n\n# comment\n*.zip\nlogs/\n*\n")
		).toEqual({
			patterns: ["logs", "*.zip"],
			problems: ['This pattern would leave out everything: "*"'],
		});
		const tooMany = Array.from({ length: 51 }, (_, i) => `p${i}`).join("\n");
		expect(parseExcludePatternLines(tooMany).problems).toEqual([
			"At most 50 patterns (you have 51)",
		]);
	});
});

describe("pattern matching", () => {
	test("a name without a slash matches anywhere", () => {
		const m = own("*.zip");
		expect(m.excludes("a.zip")).toBe(true);
		expect(m.excludes("plugins/x/b.zip")).toBe(true);
		expect(m.excludes("a.zip.txt")).toBe(false);
		expect(m.excludes("zip")).toBe(false);
	});

	test("a pattern with a slash matches from the main folder", () => {
		const m = own("plugins/*.jar");
		expect(m.excludes("plugins/a.jar")).toBe(true);
		expect(m.excludes("plugins/sub/a.jar")).toBe(false);
		expect(m.excludes("x/plugins/a.jar")).toBe(false);
		const rooted = own("/cache");
		expect(rooted.excludes("cache")).toBe(true);
		expect(rooted.excludes("cache/x.jar")).toBe(true);
		expect(rooted.excludes("plugins/cache")).toBe(false);
	});

	test("** matches any number of folders", () => {
		const m = own("**/tmp");
		expect(m.excludes("tmp")).toBe(true);
		expect(m.excludes("a/b/tmp/file")).toBe(true);
		const mid = own("plugins/**/cache");
		expect(mid.excludes("plugins/cache")).toBe(true);
		expect(mid.excludes("plugins/a/b/cache/x")).toBe(true);
		expect(mid.excludes("other/cache")).toBe(false);
		const tail = own("exports/**");
		expect(tail.excludes("exports/a.zip")).toBe(true);
		expect(tail.excludes("exports/x/y")).toBe(true);
	});

	test("? is one character, regex characters are literal", () => {
		const m = own("backup-?.tar.gz", "a+b(1)");
		expect(m.excludes("backup-1.tar.gz")).toBe(true);
		expect(m.excludes("backup-12.tar.gz")).toBe(false);
		expect(m.excludes("backup-1xtarxgz")).toBe(false);
		expect(m.excludes("a+b(1)")).toBe(true);
		expect(m.excludes("aab1")).toBe(false);
	});

	test("leaving out a folder leaves out everything in it", () => {
		const m = own("logs");
		expect(m.excludes("logs")).toBe(true);
		expect(m.excludes("logs/latest.log")).toBe(true);
		expect(m.excludes("plugins/x/logs/a/b.txt")).toBe(true);
		expect(m.excludes("logsx")).toBe(false);
		expect(m.decision("logs/a")).toBe("own");
	});

	test("literal patterns are known for find -prune", () => {
		expect(compileExcludePattern("/plugins/dynmap/web/tiles")).toMatchObject({
			anchored: true,
			literal: "plugins/dynmap/web/tiles",
		});
		expect(compileExcludePattern("logs")).toMatchObject({
			anchored: false,
			literal: "logs",
		});
		expect(compileExcludePattern("*.log").literal).toBeNull();
		expect(compileExcludePattern("a[1]").literal).toBeNull();
		expect(excludePatternMatches(compileExcludePattern("a[1]"), "a[1]")).toBe(
			true
		);
	});

	test("merge keeps everything either list leaves out", () => {
		expect(
			mergeBackupExclude(
				{ patterns: ["a"], presets: ["caches"] },
				{ patterns: ["a", "b"], presets: ["logs"] }
			)
		).toEqual({ patterns: ["a", "b"], presets: ["logs", "caches"] });
	});
});

describe("presets", () => {
	test("every preset has plain words and valid patterns", () => {
		expect(BACKUP_EXCLUDE_PRESETS.map((p) => p.id)).toEqual(ALL_PRESETS);
		expect(BACKUP_EXCLUDE_PRESETS.map((p) => p.label)).toEqual([
			"Logs",
			"Crash reports",
			"Map tiles (Dynmap, BlueMap)",
			"Caches",
		]);
		for (const preset of BACKUP_EXCLUDE_PRESETS) {
			expect(preset.description.length).toBeGreaterThan(10);
			expect(preset.description).not.toContain("—");
			expect(preset.description.toLowerCase()).not.toContain("hibernat");
			for (const pattern of preset.patterns) {
				expect(excludePatternProblem(pattern)).toBeNull();
				expect(normalizeExcludePattern(pattern)).toBe(pattern);
			}
		}
	});

	test("new servers leave out logs and crash reports", () => {
		expect(DEFAULT_BACKUP_EXCLUDE_PRESETS).toEqual(["logs", "crash-reports"]);
		expect(defaultBackupExclude()).toEqual({
			patterns: [],
			presets: ["logs", "crash-reports"],
		});
	});

	test("logs", () => {
		const m = presets(["logs"]);
		expect(m.excludes("logs/latest.log")).toBe(true);
		expect(m.excludes("logs/2026-11-28-1.log.gz")).toBe(true);
		expect(m.excludes("tf/logs/L1128000.log")).toBe(true);
		expect(m.excludes("plugins/Essentials/logs/x.txt")).toBe(true);
		expect(m.excludes("server.properties")).toBe(false);
	});

	test("crash reports", () => {
		const m = presets(["crash-reports"]);
		expect(
			m.excludes("crash-reports/crash-2026-11-28_12.00.00-server.txt")
		).toBe(true);
		expect(m.excludes("hs_err_pid42.log")).toBe(true);
		expect(m.excludes("latest.log")).toBe(false);
	});

	test("map tiles", () => {
		const m = presets(["map-tiles"]);
		expect(m.excludes("plugins/dynmap/web/tiles/world/flat/0_0/z.png")).toBe(
			true
		);
		expect(m.excludes("dynmap/web/tiles/world/t/1_1/a.webp")).toBe(true);
		expect(m.excludes("bluemap/web/maps/world/tiles/0/x.prbm")).toBe(true);
		// The plugin's own settings stay.
		expect(m.excludes("plugins/dynmap/configuration.txt")).toBe(false);
		expect(m.excludes("plugins/dynmap/web/index.html")).toBe(false);
		expect(m.excludes("plugins/BlueMap/core.conf")).toBe(false);
		expect(m.prunable.map((p) => p.literal)).toEqual([
			"plugins/dynmap/web/tiles",
			"dynmap/web/tiles",
			"bluemap/web/maps",
		]);
	});

	test("caches", () => {
		const m = presets(["caches"]);
		expect(m.excludes("cache/mojang_1.21.4.jar")).toBe(true);
		expect(m.excludes(".fabric/remappedJars/x.jar")).toBe(true);
		expect(m.excludes("plugins/x/cache")).toBe(false);
		expect(m.excludes("libraries/a.jar")).toBe(false);
		expect(m.prunable).toEqual([]);
	});
});

/** World files of every game with worlds, in each layout, with usual names. */
const WORLD_FILES = [
	"world/level.dat",
	"world/level.dat_old",
	"world/session.lock",
	"world/region/r.0.0.mca",
	"world/entities/r.0.0.mca",
	"world/poi/r.0.0.mca",
	"world/playerdata/0f0e.dat",
	"world/data/raids.dat",
	"world/DIM-1/region/r.0.0.mca",
	"world/DIM1/region/r.0.0.mca",
	"world_nether/DIM-1/region/r.0.0.mca",
	"world_the_end/DIM1/region/r.0.0.mca",
	"worlds/Bedrock level/level.dat",
	"worlds/Bedrock level/levelname.txt",
	"worlds/Bedrock level/db/000005.ldb",
	"worlds/Bedrock level/db/000006.log",
	"worlds/Bedrock level/db/CURRENT",
	"worlds/Bedrock level/db/MANIFEST-000004",
	// Worlds whose names collide with preset patterns.
	"logs/level.dat",
	"logs/region/r.0.0.mca",
	"cache/level.dat",
	"cache/region/r.0.0.mca",
	"crash-reports/region/r.1.1.mca",
	"worlds/logs/db/000001.log",
	"worlds/logs/level.dat",
] as const;

describe("presets never leave out world files", () => {
	test("by name, even below a folder a preset leaves out", () => {
		const m = presets(ALL_PRESETS);
		for (const rel of WORLD_FILES) {
			expect({ excluded: m.excludes(rel), rel }).toEqual({
				excluded: false,
				rel,
			});
		}
		expect(isWorldDataPath("worlds/x/db/000006.log")).toBe(true);
		expect(isWorldDataPath("logs/latest.log")).toBe(false);
		// A world copied into the cache keeps its world data.
		expect(m.excludes("cache/world/region/r.0.0.mca")).toBe(false);
		expect(m.excludes("cache/world/level.dat")).toBe(false);
		expect(m.excludes("cache/mojang.jar")).toBe(true);
	});

	test("world folders found on disk are never touched", () => {
		const roots = ["logs", "cache", "worlds/logs", "world"];
		const m = presets(ALL_PRESETS, roots);
		for (const rel of [
			"logs",
			"logs/session.lock",
			"logs/data/raids.dat",
			"logs/stats/x.json",
			"cache",
			"cache/advancements/x.json",
			"worlds/logs",
			"worlds/logs/anything.txt",
			"world/data/raids.dat",
		]) {
			expect({ excluded: m.excludes(rel), rel }).toEqual({
				excluded: false,
				rel,
			});
		}
		// Other logs folders are still left out.
		expect(m.excludes("plugins/x/logs/a.txt")).toBe(true);
	});

	test("a folder holding a world is not left out by a preset", () => {
		const m = presets(ALL_PRESETS, ["cache/saved"]);
		expect(m.touchesWorld("cache")).toBe(true);
		expect(m.excludes("cache/mojang.jar")).toBe(false);
		expect(m.excludes("cache/saved/stats/a.json")).toBe(false);
	});

	test("a protected path is never pruned", () => {
		const m = presets(["map-tiles"], ["dynmap/web/tiles/world"]);
		expect(m.prunable.map((p) => p.literal)).toEqual([
			"plugins/dynmap/web/tiles",
			"bluemap/web/maps",
		]);
	});

	test("own patterns are the owner's choice, with a warning", () => {
		const m = own("world_nether");
		expect(m.excludes("world_nether/DIM-1/region/r.0.0.mca")).toBe(true);
		expect(excludePatternTouchesWorld("world_nether")).toBe(true);
		expect(excludePatternTouchesWorld("*.mca")).toBe(true);
		expect(excludePatternTouchesWorld("*.zip")).toBe(false);
		expect(excludePatternTouchesWorld("*")).toBe(false);
	});
});

describe("protocol", () => {
	test("exclude RPCs are gated by the backup-exclude feature", () => {
		expect(AGENT_FEATURES).toContain("backup-exclude");
		expect(RPC_METHOD_FEATURES["backup.getExclude"]).toBe("backup-exclude");
		expect(RPC_METHOD_FEATURES["backup.setExclude"]).toBe("backup-exclude");
		expect(
			RpcMethods["backup.setExclude"].params.parse({
				settings: { presets: ["logs"] },
			})
		).toEqual({ settings: { patterns: [], presets: ["logs"] } });
		expect(
			RpcMethods["backup.getExclude"].result.parse({
				settings: { patterns: ["a"], presets: [] },
			})
		).toEqual({ settings: { patterns: ["a"], presets: [] } });
	});
});
