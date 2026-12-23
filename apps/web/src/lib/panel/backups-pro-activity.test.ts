import { describe, expect, test } from "bun:test";

import {
	ACTIVITY_CATEGORY_LABELS,
	type ActivityFilter,
	type ActivityLike,
	activityCategory,
	activityCsv,
	activityDetails,
	activityFacets,
	activityPerson,
	activityTarget,
	dayLabel,
	filterActivity,
	groupByDay,
	isFiltering,
	NO_ACTIVITY_FILTER,
} from "./activity-pro";

// ---------------------------------------------------------------------------
// Activity (activity-pro.ts)
// ---------------------------------------------------------------------------

function entry(id: string, patch: Partial<ActivityLike> = {}): ActivityLike {
	return {
		actor: null,
		actorType: "system",
		createdAt: "2026-11-20T10:00:00.000Z",
		id,
		message: id,
		type: "server.created",
		...patch,
	};
}

const mira = { email: "mira@example.com", id: "u1", name: "Mira" };

describe("activity: categories and where an entry leads", () => {
	test("types fall into a few plain categories", () => {
		expect(activityCategory("power.start")).toBe("power");
		expect(activityCategory("server.hibernate")).toBe("power");
		expect(activityCategory("server.auto_hibernate")).toBe("power");
		expect(activityCategory("server.autowake")).toBe("power");
		expect(activityCategory("backup.create")).toBe("backups");
		expect(activityCategory("schedule.run")).toBe("schedules");
		expect(activityCategory("schedules.disabled_on_revoke")).toBe("schedules");
		expect(activityCategory("files.write")).toBe("files");
		expect(activityCategory("sftp.login")).toBe("files");
		expect(activityCategory("mods.install")).toBe("mods");
		expect(activityCategory("members.invited")).toBe("access");
		expect(activityCategory("billing.paid")).toBe("billing");
		expect(activityCategory("server.plan_changed")).toBe("billing");
		expect(activityCategory("server.updated")).toBe("settings");
		expect(activityCategory("notifications.created")).toBe("settings");
		expect(activityCategory("server.disk_low")).toBe("server");
		expect(activityCategory("provision.deploy.started")).toBe("server");
		expect(activityCategory("Something.New")).toBe("other");
	});

	test("every category has a label", () => {
		for (const type of ["power.start", "x.y", "trial.ended"]) {
			expect(ACTIVITY_CATEGORY_LABELS[activityCategory(type)]).toBeTruthy();
		}
	});

	test("an entry links to the section that holds what it is about", () => {
		expect(activityTarget("backup.restore")).toEqual({
			label: "Open backups",
			segment: "backups",
		});
		expect(activityTarget("schedule.run")?.segment).toBe("schedules");
		expect(activityTarget("files.write")?.segment).toBe("files");
		expect(activityTarget("members.invited")?.segment).toBe("settings");
		expect(activityTarget("power.crashed")?.segment).toBe("console");
		expect(activityTarget("server.disk_low")).toEqual({
			label: "Open files",
			segment: "files",
		});
	});

	test("an entry about nothing you can open has no link", () => {
		expect(activityTarget("server.created")).toBeNull();
		expect(activityTarget("something.new")).toBeNull();
	});
});

describe("activity: people, filters and search", () => {
	const list = [
		entry("a", {
			actor: mira,
			actorType: "user",
			ip: "10.0.0.7",
			message: "Power start",
			type: "power.start",
		}),
		entry("b", {
			actor: mira,
			actorType: "api_key",
			message: "Created backup nightly",
			type: "backup.create",
		}),
		entry("c", {
			actorType: "schedule",
			message: "Ran Nightly restart",
			type: "schedule.run",
		}),
		entry("d", {
			message: "Disk 97.5% full",
			metadata: { usedPct: 97.5 },
			type: "server.disk_low",
		}),
		entry("e", {
			actorType: undefined,
			message: "Old entry",
			type: "server.created",
		}),
	];
	const found = (filter: Partial<ActivityFilter>) =>
		filterActivity(list, { ...NO_ACTIVITY_FILTER, ...filter }).map(
			(item) => item.id
		);

	test("a person is the member when known, else the kind of automation", () => {
		expect(activityPerson(list[0] as ActivityLike)).toEqual({
			id: "u1",
			label: "Mira",
		});
		expect(activityPerson(list[1] as ActivityLike).id).toBe("u1");
		expect(activityPerson(list[2] as ActivityLike)).toEqual({
			id: "auto:schedule",
			label: "Schedules",
		});
		expect(activityPerson(list[3] as ActivityLike)).toEqual({
			id: "auto:system",
			label: "System",
		});
		expect(activityPerson(list[4] as ActivityLike).id).toBe("auto:system");
	});

	test("facets count what occurs, most frequent first", () => {
		const facets = activityFacets(list);
		expect(facets.people).toEqual([
			{ count: 2, id: "u1", label: "Mira" },
			{ count: 2, id: "auto:system", label: "System" },
			{ count: 1, id: "auto:schedule", label: "Schedules" },
		]);
		expect(facets.categories[0]).toEqual({
			count: 2,
			id: "server",
			label: "Server",
		});
		expect(facets.categories.map((facet) => facet.id).sort()).toEqual([
			"backups",
			"power",
			"schedules",
			"server",
		]);
	});

	test("no filter keeps everything, in order", () => {
		expect(found({})).toEqual(["a", "b", "c", "d", "e"]);
		expect(isFiltering(NO_ACTIVITY_FILTER)).toBe(false);
		expect(isFiltering({ ...NO_ACTIVITY_FILTER, query: "  " })).toBe(false);
		expect(isFiltering({ ...NO_ACTIVITY_FILTER, person: "u1" })).toBe(true);
	});

	test("by type, by person, and both", () => {
		expect(found({ category: "server" })).toEqual(["d", "e"]);
		expect(found({ person: "u1" })).toEqual(["a", "b"]);
		expect(found({ person: "auto:system" })).toEqual(["d", "e"]);
		expect(found({ category: "backups", person: "u1" })).toEqual(["b"]);
		expect(found({ category: "mods" })).toEqual([]);
	});

	test("search reads the message, type, person, IP and details", () => {
		expect(found({ query: "NIGHTLY" })).toEqual(["b", "c"]);
		expect(found({ query: "power.start" })).toEqual(["a"]);
		expect(found({ query: "mira" })).toEqual(["a", "b"]);
		expect(found({ query: "mira@example" })).toEqual(["a", "b"]);
		expect(found({ query: "10.0.0.7" })).toEqual(["a"]);
		expect(found({ query: "usedpct" })).toEqual(["d"]);
		expect(found({ query: "nightly restart" })).toEqual(["c"]);
		expect(found({ person: "u1", query: "nightly" })).toEqual(["b"]);
	});
});

describe("activity: day groups", () => {
	const at = (day: number, hour: number) =>
		new Date(Date.UTC(2026, 10, day, hour)).toISOString();
	const now = Date.UTC(2026, 10, 20, 15);

	test("today, yesterday, then the date", () => {
		expect(dayLabel(at(20, 1), "UTC", now)).toBe("Today");
		expect(dayLabel(at(19, 23), "UTC", now)).toBe("Yesterday");
		expect(dayLabel(at(18, 12), "UTC", now)).toBe("Wednesday, November 18");
		expect(
			dayLabel(new Date(Date.UTC(2025, 11, 31, 12)).toISOString(), "UTC", now)
		).toBe("Wednesday, December 31, 2025");
	});

	test("just after midnight, late last night is yesterday", () => {
		const justAfterMidnight = Date.UTC(2026, 10, 20, 0, 5);
		expect(dayLabel(at(19, 23), "UTC", justAfterMidnight)).toBe("Yesterday");
	});

	test("the day is the reader's, not the server's", () => {
		// 18:00 UTC on the 19th: already the 20th in Singapore, still the 19th in New York.
		const evening = at(19, 18);
		expect(dayLabel(evening, "Asia/Singapore", now)).toBe("Today");
		expect(dayLabel(evening, "America/New_York", now)).toBe("Yesterday");
		const groups = (timeZone: string) =>
			groupByDay(
				[
					entry("a", { createdAt: at(20, 2) }),
					entry("b", { createdAt: evening }),
				],
				timeZone,
				now
			).map((group) => group.entries.length);
		expect(groups("Asia/Singapore")).toEqual([2]);
		expect(groups("Europe/London")).toEqual([1, 1]);
	});

	test("groups keep the order of the entries", () => {
		const groups = groupByDay(
			[
				entry("a", { createdAt: at(20, 14) }),
				entry("b", { createdAt: at(20, 9) }),
				entry("c", { createdAt: at(19, 22) }),
				entry("d", { createdAt: at(12, 8) }),
			],
			"UTC",
			now
		);
		expect(groups.map((group) => group.label)).toEqual([
			"Today",
			"Yesterday",
			"Thursday, November 12",
		]);
		expect(groups[0]?.entries.map((item) => item.id)).toEqual(["a", "b"]);
		expect(groupByDay([], "UTC", now)).toEqual([]);
	});
});

describe("activity: copy and export", () => {
	test("details list what is known and leave out the rest", () => {
		expect(
			activityDetails(
				entry("id1", {
					actor: mira,
					actorType: "user",
					ip: "10.0.0.7",
					message: "Power start",
					metadata: {},
					type: "power.start",
					userAgent: "Firefox",
				})
			)
		).toBe(
			[
				"What: Power start",
				"When: 2026-11-20T10:00:00.000Z",
				"Type: power.start",
				"By: Mira (mira@example.com)",
				"IP: 10.0.0.7",
				"Browser: Firefox",
				"Entry: id1",
			].join("\n")
		);
		expect(
			activityDetails(
				entry("id2", { message: "Disk full", metadata: { usedPct: 97.5 } })
			)
		).toBe(
			[
				"What: Disk full",
				"When: 2026-11-20T10:00:00.000Z",
				"Type: server.created",
				"By: System",
				'Details: {"usedPct":97.5}',
				"Entry: id2",
			].join("\n")
		);
	});

	test("CSV quotes what needs it and defuses formulas", () => {
		const csv = activityCsv([
			entry("a", {
				actor: mira,
				message: 'Said "hi", twice',
				type: "console.command",
			}),
			entry("b", { ip: "10.0.0.7", message: "=SUM(A1)", metadata: { a: 1 } }),
		]);
		expect(csv.split("\r\n")).toEqual([
			"time,type,by,message,ip,details",
			'2026-11-20T10:00:00.000Z,console.command,Mira,"Said ""hi"", twice",,',
			'2026-11-20T10:00:00.000Z,server.created,System,\'=SUM(A1),10.0.0.7,"{""a"":1}"',
		]);
	});
});
