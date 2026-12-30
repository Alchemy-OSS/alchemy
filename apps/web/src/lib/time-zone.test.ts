/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { defaultBackupName } from "./panel/backup-name";
import { formatDateTime } from "./panel/format";
import {
	clockIn,
	dayNumber,
	timeZoneButtonName,
	timeZoneLabel,
	zonedDate,
} from "./time-zone";
import {
	readTimeZoneChoice,
	saveTimeZoneChoice,
	TIME_ZONE_CHOICE_KEY,
} from "./viewer-time-zone";

const MOMENT = "2026-12-23T20:05:00.000Z";
/** `Intl` puts a narrow space before AM and PM in some versions. */
const NARROW_SPACE = /\u202f/g;

function shown(timeZone: string): string {
	return formatDateTime(MOMENT, timeZone).replace(NARROW_SPACE, " ");
}

function memoryStorage() {
	const items = new Map<string, string>();
	return {
		getItem: (key: string) => items.get(key) ?? null,
		removeItem: (key: string) => {
			items.delete(key);
		},
		setItem: (key: string, value: string) => {
			items.set(key, value);
		},
	};
}

describe("one moment in two zones", () => {
	test("reads as each reader's own date and time", () => {
		expect(shown("Asia/Singapore")).toBe("Dec 24, 2026, 4:05 AM");
		expect(shown("America/New_York")).toBe("Dec 23, 2026, 3:05 PM");
	});

	test("clock, calendar and day follow the zone", () => {
		const date = new Date(MOMENT);
		expect(clockIn(date, "Asia/Singapore")).toBe("04:05");
		expect(clockIn(date, "America/New_York")).toBe("15:05");
		expect(zonedDate(date, "Asia/Singapore")).toEqual({
			day: 24,
			hour: 4,
			minute: 5,
			month: 12,
			year: 2026,
		});
		expect(
			dayNumber(date, "Asia/Singapore") - dayNumber(date, "America/New_York")
		).toBe(1);
	});

	test("midnight is hour 0, not 24", () => {
		expect(
			clockIn(new Date("2026-12-23T16:00:00.000Z"), "Asia/Singapore")
		).toBe("00:00");
	});

	test("days count dates across a clock change", () => {
		// Berlin moved its clocks on 25 October 2026.
		const before = new Date("2026-10-24T21:30:00.000Z");
		const after = new Date("2026-10-25T23:30:00.000Z");
		expect(
			dayNumber(after, "Europe/Berlin") - dayNumber(before, "Europe/Berlin")
		).toBe(2);
	});

	test("a new backup is named by the reader's clock", () => {
		const now = new Date(MOMENT);
		expect(defaultBackupName("Asia/Singapore", now)).toBe(
			"backup-2026-12-24-0405"
		);
		expect(defaultBackupName("America/New_York", now)).toBe(
			"backup-2026-12-23-1505"
		);
	});

	test("zone names read as words", () => {
		expect(timeZoneLabel("America/Argentina/Buenos_Aires")).toBe(
			"America/Argentina/Buenos Aires"
		);
	});

	test("a zone button is read with the zone that is chosen (#274)", () => {
		expect(timeZoneButtonName("Show times in", "Auto (Europe/Berlin)")).toBe(
			"Show times in: Auto (Europe/Berlin)"
		);
		const zone = timeZoneLabel("Asia/Ho_Chi_Minh");
		expect(timeZoneButtonName("Time zone", zone)).toBe(
			"Time zone: Asia/Ho Chi Minh"
		);
	});
});

describe("the choice this browser keeps", () => {
	test("is Auto until a zone is picked, and again after", () => {
		const storage = memoryStorage();
		expect(readTimeZoneChoice(storage)).toBeNull();
		saveTimeZoneChoice("Asia/Tokyo", storage);
		expect(readTimeZoneChoice(storage)).toBe("Asia/Tokyo");
		saveTimeZoneChoice(null, storage);
		expect(readTimeZoneChoice(storage)).toBeNull();
	});

	test("ignores a zone this browser does not know", () => {
		const storage = memoryStorage();
		storage.setItem(TIME_ZONE_CHOICE_KEY, "Mars/Olympus_Mons");
		expect(readTimeZoneChoice(storage)).toBeNull();
	});
});
