/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { cookieHeaders } from "../lib/session-cookie";

describe("cookieHeaders", () => {
	test("sends the stored session cookie", async () => {
		expect(await cookieHeaders(() => "session=abc")).toEqual({
			Cookie: "session=abc",
		});
		expect(await cookieHeaders(async () => "session=abc")).toEqual({
			Cookie: "session=abc",
		});
	});

	test("sends no cookie when none is stored", async () => {
		expect(await cookieHeaders(() => null)).toEqual({});
		expect(await cookieHeaders(() => "")).toEqual({});
		expect(await cookieHeaders(async () => undefined)).toEqual({});
	});

	test("a storage read that fails sends the request signed out", async () => {
		expect(
			await cookieHeaders(() => {
				throw new Error("getValueWithKeyAsync failed");
			})
		).toEqual({});
		expect(
			await cookieHeaders(() => Promise.reject(new Error("keychain locked")))
		).toEqual({});
	});
});
