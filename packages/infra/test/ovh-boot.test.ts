import { describe, expect, test } from "bun:test";

import { gameServerUserData } from "../src/cloud-init";
import {
	AGENT_BUNDLE_PATH,
	ovhGameServerUserData,
	ovhVolumeDevice,
	type OvhUserDataOptions,
} from "../src/ovh-boot";

const SHA = "a".repeat(64);
const TOKEN = "t".repeat(43);
const options: OvhUserDataOptions = {
	agent: {
		bundleSha256: SHA,
		controlPlaneUrl: "https://api.example.com/",
		serverId: "65a1b2c3d4e5f60718293a4b",
		token: TOKEN,
	},
	filterSection: "\n# inbound filter section\n",
	host: {
		authorizedKeys: [],
		image: "ghcr.io/example/game@sha256:".concat("b".repeat(64)),
	},
	volumeId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
};

describe("OVH first-boot user data", () => {
	test("starts with the same first-boot script as a Hetzner VM", () => {
		const script = ovhGameServerUserData(options);
		expect(script.startsWith(gameServerUserData(options.host))).toBe(true);
	});

	test("runs the inbound filter before the agent can start", () => {
		const script = ovhGameServerUserData(options);
		const filter = script.indexOf("# inbound filter section");
		expect(filter).toBeGreaterThan(gameServerUserData(options.host).length - 1);
		expect(filter).toBeLessThan(script.indexOf("systemctl enable --now"));
	});

	test("mounts the attached volume and formats it only when blank", () => {
		const script = ovhGameServerUserData(options);
		expect(ovhVolumeDevice(options.volumeId)).toBe(
			"/dev/disk/by-id/virtio-0f1e2d3c-4b5a-6978-8"
		);
		expect(script).toContain(`OVH_DEVICE='${ovhVolumeDevice(options.volumeId)}'`);
		const blankCheck = script.indexOf('if ! blkid "$OVH_DEVICE"');
		const format = script.indexOf("mkfs.ext4");
		expect(blankCheck).toBeGreaterThan(-1);
		expect(format).toBeGreaterThan(blankCheck);
		expect(script).toContain("defaults,nofail,discard");
	});

	test("fetches the agent over https with the token in a header file and pins its hash", () => {
		const script = ovhGameServerUserData(options);
		expect(script).toContain(
			`'https://api.example.com${AGENT_BUNDLE_PATH}'`
		);
		expect(script).toContain("--proto '=https'");
		expect(script).toContain(`Authorization: Bearer ${TOKEN}`);
		const curlLine = script
			.split("\n")
			.find((line) => line.includes("retry curl"));
		expect(curlLine).not.toContain(TOKEN);
		expect(script).toContain(`echo "${SHA}  /opt/alchemy-agent/agent.js.new" | sha256sum -c -`);
		expect(script.indexOf("sha256sum -c -")).toBeLessThan(
			script.indexOf("systemctl enable --now alchemy-agent.service")
		);
	});

	test("runs the agent with the shared unit env and the SFTP key on the volume", () => {
		const script = ovhGameServerUserData(options);
		expect(script).toContain(`AGENT_TOKEN=${TOKEN}`);
		expect(script).toContain("AGENT_SERVER_ID=65a1b2c3d4e5f60718293a4b");
		expect(script).toContain('AGENT_REQUIRE_IMAGE_DIGEST=true');
		expect(script).toContain("AGENT_SFTP_HOST_KEY_DIR=/mnt/gamevol/.alchemy-agent");
		expect(script).toContain("ExecStart=/usr/local/bin/bun /opt/alchemy-agent/agent.js");
	});

	test("refuses inputs that would be unsafe in the script", () => {
		const broken = (patch: Partial<OvhUserDataOptions["agent"]>) => () =>
			ovhGameServerUserData({
				...options,
				agent: { ...options.agent, ...patch },
			});
		expect(broken({ controlPlaneUrl: "http://api.example.com" })).toThrow(
			"must be https"
		);
		expect(broken({ token: "short" })).toThrow("agent token");
		expect(broken({ token: `${TOKEN}'\nrm -rf /` })).toThrow("agent token");
		expect(broken({ bundleSha256: "abc" })).toThrow("SHA-256");
		expect(broken({ serverId: "../etc" })).toThrow("server id");
		expect(() =>
			ovhGameServerUserData({ ...options, volumeId: "x; reboot" })
		).toThrow("volume id");
	});
});
