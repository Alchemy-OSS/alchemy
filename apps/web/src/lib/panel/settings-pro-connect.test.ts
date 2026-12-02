import { describe, expect, test } from "bun:test";

import {
	addressHost,
	portAddress,
	sftpCommand,
	sftpUrl,
} from "./settings-connect";

describe("settings connect", () => {
	test("the host of an address drops the port", () => {
		expect(addressHost("play.example.com:25565")).toBe("play.example.com");
		expect(addressHost("play.example.com")).toBe("play.example.com");
		expect(addressHost(" 203.0.113.7:25565 ")).toBe("203.0.113.7");
		expect(addressHost("[2001:db8::1]:25565")).toBe("[2001:db8::1]");
		expect(addressHost("2001:db8::1")).toBe("2001:db8::1");
		expect(addressHost("")).toBeNull();
		expect(addressHost(null)).toBeNull();
	});

	test("an extra port gets the server's host", () => {
		expect(portAddress("play.example.com", 8123)).toBe("play.example.com:8123");
		expect(portAddress(null, 8123)).toBeNull();
	});

	test("the SFTP command and link need a host and a username", () => {
		const target = {
			host: "sftp.example.com",
			port: 2022,
			username: "sam.6b09",
		};
		expect(sftpCommand(target)).toBe("sftp -P 2022 sam.6b09@sftp.example.com");
		expect(sftpUrl(target)).toBe("sftp://sam.6b09@sftp.example.com:2022");
		expect(sftpUrl({ ...target, username: "sam@example.com" })).toBe(
			"sftp://sam%40example.com@sftp.example.com:2022"
		);
		expect(sftpCommand({ ...target, username: null })).toBeNull();
		expect(sftpUrl({ ...target, host: null })).toBeNull();
	});
});
