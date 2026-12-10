import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
	NODE_HTTPS_CONTAINER,
	type NodeAgentHttps,
} from "@alchemy/shared/node-https";
import type { NodeAgentStatus } from "@alchemy/shared/nodes";

import {
	HTTPS_CERT_FILE,
	HTTPS_CONFIG_FILE,
	HTTPS_KEY_FILE,
	httpsCaddyfile,
	httpsConfigFiles,
	httpsRun,
} from "../src/node/https-front";
import { NodeHost } from "../src/node/node-host";
import { EgressMeter } from "../src/node/usage";
import { WORKLOAD_CONTAINER } from "../src/node/workload-args";
import { WorkloadRunner } from "../src/node/workload-runner";
import { tempDir } from "./helpers";
import {
	FakeHostCommands,
	PROXY_IMAGE,
	testAgentHttps,
	testAgentWorkload,
	testHostDirs,
} from "./node-fakes";

/**
 * The HTTPS front of a named node (src/node/https-front.ts): the proxy's
 * config file per TLS mode, equal to the files under fixtures/https that
 * `caddy adapt` (Caddy 2.11) accepted; nothing that needs port 80 in any
 * mode (TLS-ALPN on 443 is the only ACME challenge, no redirect listener);
 * the operator's key only in a root-only file; and the container's life
 * next to the workload on a host faked at the command line.
 */

const CERT =
	"-----BEGIN CERTIFICATE-----\nnot-a-real-cert-0001\n-----END CERTIFICATE-----\n";
const KEY =
	"-----BEGIN PRIVATE KEY-----\nnot-a-real-key-00002\n-----END PRIVATE KEY-----\n";
const MODES: Record<string, NodeAgentHttps> = {
	"acme-ca": testAgentHttps({
		acmeCa: "https://acme-staging-v02.api.letsencrypt.org/directory",
		acmeEmail: "ops@example.com",
	}),
	"acme-default": testAgentHttps(),
	"acme-email": testAgentHttps({ acmeEmail: "ops@example.com" }),
	internal: testAgentHttps({ tls: "internal" }),
	provided: testAgentHttps({ certPem: CERT, keyPem: KEY, tls: "provided" }),
};
const DIRS = { config: "/var/lib/alchemy-agent/https", data: "/data/https" };
const count = (text: string, part: string) => text.split(part).length - 1;
const fixture = async (name: string) =>
	(
		await readFile(
			join(import.meta.dir, "fixtures", "https", `${name}.Caddyfile`),
			"utf8"
		)
	).replace(/\r\n/g, "\n");

describe("the HTTPS front's config", () => {
	for (const [name, https] of Object.entries(MODES)) {
		test(`${name}: the Caddyfile is the checked one`, async () => {
			expect(httpsCaddyfile(https, 7980)).toBe(await fixture(name));
		});
	}

	test("no mode listens on port 80 or redirects: one https:// site, redirects off", () => {
		for (const https of Object.values(MODES)) {
			const file = httpsCaddyfile(https, 7980);
			expect(file).toContain("\tauto_https disable_redirects\n");
			expect(file).toContain(`\nhttps://${https.host} {\n`);
			expect(file).not.toContain("http://");
			expect(file).not.toContain(":80");
			expect(file).not.toContain("http_port");
			expect(file).toContain("\tadmin off\n");
		}
	});

	test("acme: every issuer has the HTTP challenge off, so TLS-ALPN on 443 is the only one", () => {
		for (const name of ["acme-default", "acme-email", "acme-ca"]) {
			const file = httpsCaddyfile(MODES[name] as NodeAgentHttps, 7980);
			const issuers = count(file, "issuer acme {");
			expect(issuers).toBeGreaterThan(0);
			expect(count(file, "disable_http_challenge")).toBe(issuers);
			expect(file).not.toContain("disable_tlsalpn_challenge");
			expect(file).not.toContain("dns ");
		}
		// The second CA (ZeroSSL) only with an account email, and never next to the operator's own CA.
		expect(
			count(
				httpsCaddyfile(MODES["acme-default"] as NodeAgentHttps, 1),
				"issuer acme {"
			)
		).toBe(1);
		expect(
			count(
				httpsCaddyfile(MODES["acme-email"] as NodeAgentHttps, 1),
				"issuer acme {"
			)
		).toBe(2);
		expect(
			count(
				httpsCaddyfile(MODES["acme-ca"] as NodeAgentHttps, 1),
				"issuer acme {"
			)
		).toBe(1);
	});

	test("the container publishes 443/tcp and nothing else, and no secret is on its command line", () => {
		for (const https of Object.values(MODES)) {
			const run = httpsRun(testAgentWorkload({ https }), DIRS);
			const args = run?.args ?? [];
			const published = args.filter(
				(_, index) => args[index - 1] === "--publish"
			);
			expect(published).toEqual(["443:443/tcp"]);
			const line = [...args, ...(run?.command ?? [])].join(" ");
			expect(line).not.toContain("not-a-real-key");
			expect(line).toContain("--read-only");
			expect(line).toContain(`${DIRS.config}:/etc/alchemy-https:ro`);
			expect(run?.env).toEqual({});
			expect(run?.command[0]).toBe(PROXY_IMAGE);
		}
		expect(httpsRun(testAgentWorkload(), DIRS)).toBeNull();
	});

	test("provided: the certificate and key are config files; without them it refuses", () => {
		expect(httpsConfigFiles(MODES.provided as NodeAgentHttps, 7980)).toEqual({
			[HTTPS_CERT_FILE]: CERT,
			[HTTPS_CONFIG_FILE]: httpsCaddyfile(
				MODES.provided as NodeAgentHttps,
				7980
			),
			[HTTPS_KEY_FILE]: KEY,
		});
		expect(
			Object.keys(
				httpsConfigFiles(MODES["acme-default"] as NodeAgentHttps, 7980)
			)
		).toEqual([HTTPS_CONFIG_FILE]);
		expect(() =>
			httpsConfigFiles(testAgentHttps({ tls: "provided" }), 7980)
		).toThrow("provided needs a certificate and its key");
	});

	test("a new certificate, image or port changes the container's hash; the same config does not", () => {
		const hash = (https: NodeAgentHttps, port = 7980) =>
			httpsRun(testAgentWorkload({ https, port }), DIRS)?.hash;
		const base = MODES.provided as NodeAgentHttps;
		expect(hash(base)).toBe(hash({ ...base }));
		expect(hash({ ...base, certPem: `${CERT}more\n` })).not.toBe(hash(base));
		expect(hash({ ...base, keyPem: `${KEY}more\n` })).not.toBe(hash(base));
		expect(hash(base, 7981)).not.toBe(hash(base));
		expect(hash(MODES.internal as NodeAgentHttps)).not.toBe(hash(base));
	});
});

describe("the HTTPS front next to the workload", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	let runner: WorkloadRunner | null = null;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		runner?.stop();
		runner = null;
		await cleanup();
	});

	function world() {
		const host = new FakeHostCommands();
		const reports: NodeAgentStatus[] = [];
		const tls = { answers: false, probed: [] as string[] };
		runner = new WorkloadRunner({
			host: new NodeHost({ ...testHostDirs(dir), run: host.run }),
			meter: new EgressMeter({
				bootId: async () => "boot-1",
				file: join(dir, "state", "node-egress.json"),
			}),
			onStatus: (status) => reports.push(status),
			probe: () => Promise.resolve(true),
			stateFile: join(dir, "state", "node-workload.json"),
			tlsProbe: (https) => {
				tls.probed.push(https.host);
				return Promise.resolve(tls.answers);
			},
		});
		const runsOf = (name: string) =>
			host
				.lines()
				.filter((line) =>
					line.startsWith(`docker run --detach --name ${name} `)
				).length;
		return { host, reports, runner, runsOf, tls };
	}
	const configDir = () => testHostDirs(dir).httpsConfigDir;

	test("without https no front runs, nothing is probed and no config is written", async () => {
		const { host, reports, runner: r, tls } = world();
		await r.apply(testAgentWorkload());
		expect(host.containers.has(NODE_HTTPS_CONTAINER)).toBe(false);
		expect(tls.probed).toEqual([]);
		expect(reports.at(-1)?.httpsReadyAt).toBeNull();
		expect(await stat(configDir()).catch(() => null)).toBeNull();
	});

	test("provided: key and certificate land in root-only files, never in a command or an env file", async () => {
		const { host, runner: r } = world();
		await r.apply(
			testAgentWorkload({ https: MODES.provided as NodeAgentHttps })
		);
		expect(host.containers.get(NODE_HTTPS_CONTAINER)?.image).toBe(PROXY_IMAGE);
		expect(host.containers.get(NODE_HTTPS_CONTAINER)?.envFile).toBe("");
		expect((await readdir(configDir())).sort()).toEqual(
			[HTTPS_CONFIG_FILE, HTTPS_CERT_FILE, HTTPS_KEY_FILE].sort()
		);
		expect(await readFile(join(configDir(), HTTPS_KEY_FILE), "utf8")).toBe(KEY);
		expect(await readFile(join(configDir(), HTTPS_CONFIG_FILE), "utf8")).toBe(
			await fixture("provided")
		);
		// Windows keeps no POSIX mode bits; the gate runs this on Linux.
		if (process.platform !== "win32") {
			expect((await stat(configDir())).mode % 0o1000).toBe(0o700);
			for (const name of await readdir(configDir())) {
				expect((await stat(join(configDir(), name))).mode % 0o1000).toBe(0o600);
			}
		}
		for (const line of host.lines()) {
			expect(line).not.toContain("not-a-real-key");
		}
		// The proxy's image is pulled by digest like the workload's.
		expect(host.pulled).toContain(PROXY_IMAGE);
	});

	test("the name is reported ready once the handshake answers, and again after a new front", async () => {
		const { reports, runner: r, tls } = world();
		const https = MODES["acme-default"] as NodeAgentHttps;
		await r.apply(testAgentWorkload({ https }));
		expect(tls.probed).toEqual([https.host]);
		expect(reports.at(-1)?.httpsReadyAt).toBeNull();
		tls.answers = true;
		await r.checkHealth();
		const readyAt = reports.at(-1)?.httpsReadyAt;
		expect(typeof readyAt).toBe("number");
		// Ready stays ready: no further probe.
		const probes = tls.probed.length;
		await r.checkHealth();
		expect(tls.probed.length).toBe(probes);
		// Another certificate source is another front: it has to answer anew.
		tls.answers = false;
		await r.apply(
			testAgentWorkload({ https: MODES.internal as NodeAgentHttps })
		);
		expect(reports.at(-1)?.httpsReadyAt).toBeNull();
	});

	test("a changed config recreates the front only; the same config recreates nothing", async () => {
		const { host, runner: r, runsOf } = world();
		const https = MODES.provided as NodeAgentHttps;
		await r.apply(testAgentWorkload({ https }));
		await r.apply(testAgentWorkload({ https }));
		expect(runsOf(NODE_HTTPS_CONTAINER)).toBe(1);
		expect(runsOf(WORKLOAD_CONTAINER)).toBe(1);
		const renewed = `${KEY}renewed\n`;
		await r.apply(testAgentWorkload({ https: { ...https, keyPem: renewed } }));
		expect(runsOf(NODE_HTTPS_CONTAINER)).toBe(2);
		expect(runsOf(WORKLOAD_CONTAINER)).toBe(1);
		// Nothing of the old key is left in the directory.
		expect(await readFile(join(configDir(), HTTPS_KEY_FILE), "utf8")).toBe(
			renewed
		);
		expect(host.containers.has(NODE_HTTPS_CONTAINER)).toBe(true);
	});

	test("https taken away: the front is removed and its key leaves the disk; the workload keeps running", async () => {
		const { host, runner: r, runsOf } = world();
		await r.apply(
			testAgentWorkload({ https: MODES.provided as NodeAgentHttps })
		);
		await r.apply(testAgentWorkload());
		expect(host.containers.has(NODE_HTTPS_CONTAINER)).toBe(false);
		expect(host.containers.has(WORKLOAD_CONTAINER)).toBe(true);
		expect(runsOf(WORKLOAD_CONTAINER)).toBe(1);
		expect(await stat(configDir()).catch(() => null)).toBeNull();
	});

	test("no workload at all: the front goes with it", async () => {
		const { host, runner: r } = world();
		await r.apply(
			testAgentWorkload({ https: MODES.internal as NodeAgentHttps })
		);
		await r.apply(null);
		expect(host.containers.size).toBe(0);
		expect(await stat(configDir()).catch(() => null)).toBeNull();
	});
});
