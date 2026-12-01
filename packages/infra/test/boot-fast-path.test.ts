/**
 * v5 H2 fast path of the game VM's first boot: on the golden image it skips
 * apt, the Docker restart and the image pre-pull, and it does exactly what
 * it did before on the stock image. The sections run under bash with stub
 * commands in a temp folder (no root, no network). The control-plane and
 * waker scripts must not change at all: a change would replace those VMs.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { GAMES } from "@alchemy/shared/games";
import { SHELL_HELPERS } from "../src/boot-shell";
import {
	controlPlaneUserData,
	DOCKER_DAEMON_JSON_PATH,
	dockerDaemonConfig,
	GAME_APT_SECTION,
	gameServerUserData,
	wakerUserData,
} from "../src/cloud-init";
import { buildGameServerCommand } from "../src/commands";
import { HetznerApiError, hetznerDelete } from "../src/hetzner-api";
import { bashSandbox, shellPath } from "./bash-sandbox";

const pinnedImage = GAMES["minecraft-java"].image;
const LEGACY_HEADER = `#!/bin/bash
# alchemy-game-cloud first-boot setup
set -uo pipefail
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
${SHELL_HELPERS}
# Key-only SSH (Hetzner already disables passwords when keys are injected;
# make it explicit).
mkdir -p /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/60-alchemy.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
`;
const LEGACY_APT = `
retry apt-get -o DPkg::Lock::Timeout=600 update
apt_install ca-certificates curl gnupg jq tar zip unzip xz-utils
`;

describe("unchanged scripts (a change would replace the VM)", () => {
	test("control plane and waker keep the legacy header and no fast path", () => {
		for (const script of [controlPlaneUserData(), wakerUserData()]) {
			expect(script.startsWith(`${LEGACY_HEADER}${LEGACY_APT}`)).toBe(true);
			expect(script).not.toContain("packages_missing");
			expect(script).not.toContain("DOCKERD_CHANGED");
		}
	});

	test("the game script keeps the same SSH section, then the fast path", () => {
		const script = gameServerUserData({ image: pinnedImage });
		expect(script.startsWith(`${LEGACY_HEADER}${GAME_APT_SECTION}`)).toBe(true);
	});
});

describe("base packages", () => {
	const setup = (installed: readonly string[]) => {
		const box = bashSandbox();
		box.stub(
			"dpkg-query",
			`case " ${installed.join(" ")} " in *" \${@: -1} "*) echo "install ok installed" ;; *) exit 1 ;; esac`
		);
		box.stub("apt-get", `echo "apt-get $*" >> "${box.calls}"`);
		return box;
	};
	const all = [
		"ca-certificates",
		"curl",
		"gnupg",
		"jq",
		"tar",
		"zip",
		"unzip",
		"xz-utils",
	];

	test("all installed (golden image): no apt-get at all", () => {
		const result = setup(all).run(GAME_APT_SECTION);
		expect(result.exitCode).toBe(0);
		expect(result.calls).toEqual([]);
		expect(result.stdout).toContain("skipping apt-get");
	});

	test("one missing (stock image): update, then install the whole set", () => {
		const result = setup(all.filter((name) => name !== "jq")).run(
			GAME_APT_SECTION
		);
		expect(result.calls).toEqual([
			"apt-get -o DPkg::Lock::Timeout=600 update",
			`apt-get -o DPkg::Lock::Timeout=600 install -y --no-install-recommends ${all.join(" ")}`,
		]);
	});
});

describe("Docker restart", () => {
	const dockerPart = (dir: string) => {
		const script = gameServerUserData({ image: pinnedImage });
		const start = script.indexOf("mkdir -p /etc/docker");
		const end = script.indexOf("\n# Container egress policy");
		return script
			.slice(start, end)
			.replaceAll("/etc/docker", shellPath(join(dir, "docker")));
	};
	const setup = (existing: string | null) => {
		const box = bashSandbox();
		box.stub("docker", "exit 0");
		box.stub("systemctl", `echo "systemctl $*" >> "${box.calls}"`);
		mkdirSync(join(box.dir, "docker"));
		if (existing !== null) {
			writeFileSync(join(box.dir, "docker", "daemon.json"), existing);
		}
		return box;
	};
	const current = `${JSON.stringify(dockerDaemonConfig(), null, 2)}\n`;

	test("same settings (golden image): Docker keeps running, no restart", () => {
		const box = setup(current);
		const result = box.run(dockerPart(box.dir));
		expect(result.calls).toEqual([
			"systemctl enable docker",
			"systemctl start docker",
		]);
		expect(result.stdout).toContain("not restarting docker");
		expect(existsSync(join(box.dir, "docker", "daemon.json.alchemy"))).toBe(
			false
		);
	});

	test("changed or missing settings: written, then Docker restarts", () => {
		for (const existing of ['{"icc": true}\n', null]) {
			const box = setup(existing);
			const result = box.run(dockerPart(box.dir));
			expect(result.calls).toEqual([
				"systemctl enable docker",
				"systemctl restart docker",
			]);
			expect(readFileSync(join(box.dir, "docker", "daemon.json"), "utf8")).toBe(
				current
			);
		}
		expect(DOCKER_DAEMON_JSON_PATH).toBe("/etc/docker/daemon.json");
	});
});

describe("image pre-pull", () => {
	const prepullPart = () => {
		const script = gameServerUserData({ image: pinnedImage });
		const start = script.indexOf("if docker image inspect");
		return script.slice(start, script.indexOf("\nfi\n", start) + 4);
	};
	const setup = (present: boolean) => {
		const box = bashSandbox();
		box.stub(
			"docker",
			`echo "docker $*" >> "${box.calls}"; exit ${present ? 0 : 1}`
		);
		box.stub("systemd-run", `echo "systemd-run $1" >> "${box.calls}"`);
		return box;
	};

	test("a pinned image already on disk is not pulled", () => {
		const result = setup(true).run(prepullPart());
		expect(result.calls).toEqual([`docker image inspect ${pinnedImage}`]);
		expect(result.stdout).toContain("game image already present");
	});

	test("a pinned image not on disk is pre-pulled in the background", () => {
		const result = setup(false).run(prepullPart());
		expect(result.calls).toEqual([
			`docker image inspect ${pinnedImage}`,
			"systemd-run --unit=alchemy-prepull",
		]);
	});

	test("a tag is always pre-pulled (its content may have moved)", () => {
		const script = gameServerUserData({
			image: "itzg/minecraft-server:latest",
		});
		expect(script).not.toContain("docker image inspect");
		expect(script).toContain("systemd-run --unit=alchemy-prepull");
	});
});

describe("golden image reaches the game stacks", () => {
	test("a platform-wide GS_IMAGE is passed to every game stack deploy", () => {
		const saved = process.env.GS_IMAGE;
		try {
			process.env.GS_IMAGE = "123456789";
			const command = buildGameServerCommand("deploy", {
				env: {
					GS_AGENT_TOKEN: "a".repeat(40),
					GS_CONTROL_PLANE_URL: "https://api.example.com",
					GS_GAME_ID: "cs2",
					GS_LOCATION: "fsn1",
					GS_PLAN_ID: "ember",
					GS_RUNNING: "true",
					GS_SERVER_ID: "s1",
					GS_SLUG: "cs2-abc123",
				},
				hcloudToken: "tok",
				repoRoot: join(import.meta.dir, "../../.."),
				stage: "gs-x1",
			});
			expect(command.env.GS_IMAGE).toBe("123456789");
		} finally {
			if (saved === undefined) {
				delete process.env.GS_IMAGE;
			} else {
				process.env.GS_IMAGE = saved;
			}
		}
	});
});

describe("Hetzner DELETE", () => {
	test("sends DELETE with the token and reads an empty answer as null", async () => {
		const seen: { init: unknown; url: string }[] = [];
		const body = await hetznerDelete("/images/4", {
			fetch: (url, init) => {
				seen.push({ init, url });
				return Promise.resolve(new Response(null, { status: 204 }));
			},
			token: "t",
		});
		expect(body).toBeNull();
		expect(seen[0]?.url).toBe("https://api.hetzner.cloud/v1/images/4");
		expect(seen[0]?.init).toEqual({
			headers: { Accept: "application/json", Authorization: "Bearer t" },
			method: "DELETE",
		});
	});

	test("errors carry the status; a token is required", async () => {
		const error = await hetznerDelete("/servers/1", {
			fetch: () => Promise.resolve(new Response("locked", { status: 423 })),
			token: "t",
		}).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(HetznerApiError);
		expect((error as HetznerApiError).status).toBe(423);
		await expect(hetznerDelete("/servers/1", { token: "" })).rejects.toThrow(
			"token is required for DELETE"
		);
	});
});
