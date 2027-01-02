import { describe, expect, test } from "bun:test";
import { isLocalDateTime } from "@alchemy/shared/schedules";
import {
	dateTimeText,
	dayOf,
	parseDateTime,
	parseTime,
	timeOf,
	valueAt,
} from "@alchemy/ui/lib/date-time";

const VALUE = "2027-01-03T18:00";

describe("the shared date and time field", () => {
	test("reads typed dates into the stored format", () => {
		for (const text of [
			VALUE,
			"2027-01-03 18:00",
			"Jan 3, 2027, 6:00 PM",
			"january 3rd 2027 6pm",
			"3 Jan 2027 1800",
			" 3 January 2027, 18:00 ",
		]) {
			expect(parseDateTime(text, "09:30")).toBe(VALUE);
		}
		expect(isLocalDateTime(VALUE)).toBe(true);
	});

	test("a date without a time keeps the time", () => {
		expect(parseDateTime("Jan 5, 2027", "18:00")).toBe("2027-01-05T18:00");
		expect(parseDateTime("2027-01-05,", "18:00")).toBe("2027-01-05T18:00");
		expect(parseDateTime("2027-01-05", "")).toBeNull();
	});

	test("anything else is no value", () => {
		for (const text of [
			"",
			"tomorrow",
			"Jan 3, 202",
			"Feb 30, 2027",
			"2027-02-29 10:00",
			"2027-13-01 10:00",
			"Foo 3, 2027",
			"1/3/2027",
			"Jan 3, 2027, 6:00 P",
			"Jan 3, 2027, 25:00",
		]) {
			expect(parseDateTime(text, "18:00")).toBeNull();
		}
	});

	test("reads 12 and 24 hour times", () => {
		expect(parseTime("12:00 AM")).toBe("00:00");
		expect(parseTime("12 pm")).toBe("12:00");
		expect(parseTime("930")).toBe("09:30");
		expect(parseTime("23:59")).toBe("23:59");
		for (const text of ["6", "13 pm", "24:00", "6:60", "6:3"]) {
			expect(parseTime(text)).toBeNull();
		}
	});

	test("what it shows reads back as the same value", () => {
		expect(dateTimeText(VALUE)).toBe("Jan 3, 2027, 6:00 PM");
		expect(dateTimeText("")).toBe("");
		for (let hour = 0; hour < 24; hour += 1) {
			const value = `2028-02-29T${String(hour).padStart(2, "0")}:05`;
			expect(parseDateTime(dateTimeText(value), "")).toBe(value);
		}
	});

	test("a day from the calendar gives the same value back", () => {
		const day = dayOf(VALUE);
		expect(day && valueAt(day, timeOf(VALUE))).toBe(VALUE);
		expect(dayOf("")).toBeUndefined();
	});
});
