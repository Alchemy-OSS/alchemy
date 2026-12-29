import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { SNAT_CHAIN, SNAT_ENV_KEY } from "@alchemy/shared/fleet";
import { GAME_NETWORK_SUBNET } from "@alchemy/shared/protocol";

import { egressScript } from "../src/egress-policy";
import {
	DOCKER_BRIDGE_STUB,
	POSIX_HOST,
	readLines,
	readOrEmpty,
	stubHost,
} from "./stub-host";

/*
 * The VM's egress script (cloud-init's alchemy-egress unit) run for real
 * in bash, against stub docker, ip and iptables commands that keep the
 * firewall state in files. Linux only: see POSIX_HOST.
 */

const FLOATING_IPV4 = "203.0.113.7";
const SNAT_JUMP = `-A POSTROUTING -j ${SNAT_CHAIN}`;
const DOCKER_MASQUERADE = `-A POSTROUTING -s ${GAME_NETWORK_SUBNET} ! -o alchemy0 -j MASQUERADE`;
const SNAT_RULE = `-A ${SNAT_CHAIN} -s ${GAME_NETWORK_SUBNET} ! -d ${GAME_NETWORK_SUBNET} -j SNAT --to-source ${FLOATING_IPV4}`;

const lines = (values: readonly string[]): string =>
	values.map((line) => `${line}\n`).join("");

/** The filter chains (v3 H2): iptables calls and the restore input. */
const runFilterEgress = (options: {
	allowSmtp?: boolean;
	jumpPresent?: boolean;
	restoreFails?: boolean;
}) => {
	const host = stubHost("alchemy-egress-");
	const calls = join(host.dir, "calls.log");
	const restoreInput = join(host.dir, "restore.txt");
	host.stub("docker", DOCKER_BRIDGE_STUB);
	const jumpCheck = options.jumpPresent === false ? "exit 1" : "exit 0";
	host.stub(
		"iptables",
		`echo "iptables $*" >> "${calls}"
case "$*" in *"-C DOCKER-USER -i alchemy0"*) ${jumpCheck} ;; esac
exit 0`
	);
	host.stub(
		"iptables-restore",
		`cat >> "${restoreInput}"; exit ${options.restoreFails ? 1 : 0}`
	);
	// Never touch the real IPv6 firewall of the machine running the tests.
	host.stub("ip6tables", "exit 0");
	host.stub("ip6tables-restore", "cat > /dev/null; exit 0");
	const result = host.run(egressScript(), {
		ALCHEMY_ALLOW_SMTP: options.allowSmtp ? "1" : "0",
	});
	return {
		calls: readOrEmpty(calls),
		exitCode: result.exitCode,
		restore: readOrEmpty(restoreInput),
	};
};

interface SnatRun {
	readonly addresses?: readonly string[];
	readonly chain?: readonly string[] | null;
	readonly natRestoreFails?: boolean;
	readonly postrouting?: readonly string[];
	readonly snat?: string;
}

/**
 * The SNAT chain (v6 H1): fake ip and iptables keep the nat POSTROUTING
 * chain and the SNAT chain in files.
 */
const runSnatEgress = (options: SnatRun) => {
	const host = stubHost("alchemy-snat-");
	const postrouting = join(host.dir, "postrouting");
	const chain = join(host.dir, "snat-chain");
	writeFileSync(postrouting, lines(options.postrouting ?? [DOCKER_MASQUERADE]));
	if (options.chain) {
		writeFileSync(chain, lines(options.chain));
	}
	host.stub("docker", DOCKER_BRIDGE_STUB);
	host.stub(
		"ip",
		`if [ "$*" = "-4 -o addr show" ]; then
  for a in ${(options.addresses ?? []).join(" ")}; do
    echo "2: eth0    inet $a/32 scope global eth0\\       valid_lft forever preferred_lft forever"
  done
fi
exit 0`
	);
	host.stub(
		"iptables",
		`PR="${postrouting}"; CHAIN="${chain}"
case "$*" in
  "-w -t nat -S POSTROUTING") echo "-P POSTROUTING ACCEPT"; cat "$PR"; exit 0 ;;
  "-w -t nat -D POSTROUTING -j ${SNAT_CHAIN}")
    grep -qxF -- "${SNAT_JUMP}" "$PR" || exit 1
    awk -v j="${SNAT_JUMP}" '$0 == j && !done { done = 1; next } { print }' "$PR" > "$PR.tmp"
    mv "$PR.tmp" "$PR"; exit 0 ;;
  "-w -t nat -I POSTROUTING 1 -j ${SNAT_CHAIN}")
    { echo "${SNAT_JUMP}"; cat "$PR"; } > "$PR.tmp"; mv "$PR.tmp" "$PR"; exit 0 ;;
  "-w -t nat -nL ${SNAT_CHAIN}") [ -f "$CHAIN" ]; exit $? ;;
  "-w -t nat -X ${SNAT_CHAIN}") [ -s "$CHAIN" ] && exit 1; rm -f "$CHAIN"; exit 0 ;;
esac
exit 0`
	);
	host.stub(
		"iptables-restore",
		`input="$(cat)"
case "$input" in
  "*nat"*)
    ${options.natRestoreFails ? "exit 1" : ""}
    printf '%s\\n' "$input" | grep -- "^-A ${SNAT_CHAIN} " > "${chain}" || true
    ;;
esac
exit 0`
	);
	host.stub("ip6tables", "exit 0");
	host.stub("ip6tables-restore", "cat > /dev/null; exit 0");
	const env = {
		ALCHEMY_ALLOW_SMTP: "0",
		...(options.snat === undefined ? {} : { [SNAT_ENV_KEY]: options.snat }),
	};
	const result = host.run(egressScript(), env);
	return {
		chain: readLines(chain),
		exitCode: result.exitCode,
		output: result.stdout,
		postrouting: readLines(postrouting) ?? [],
		rerun: () => host.run(egressScript(), env).exitCode,
		state: { chain, postrouting },
	};
};

describe.skipIf(!POSIX_HOST)("egress filter chains on a host (v3 H2)", () => {
	test("egress script loads one restore transaction and attaches the jumps", () => {
		const run = runFilterEgress({});
		expect(run.exitCode).toBe(0);
		expect(run.restore.startsWith("*filter\n:ALCHEMY-DROP - [0:0]\n")).toBe(
			true
		);
		expect(run.restore).toContain(
			"-A ALCHEMY-EGRESS -d 169.254.0.0/16 -j ALCHEMY-DROP"
		);
		// Azure's host service, but not the DNS server on the same address.
		expect(run.restore).toContain(
			"-A ALCHEMY-EGRESS -d 168.63.129.16 -p tcp -m multiport --dports 80,32526 -j ALCHEMY-DROP"
		);
		expect(run.restore).toContain("--dports 25,465,587 -j ALCHEMY-DROP");
		expect(run.restore.trimEnd().endsWith("COMMIT")).toBe(true);
		expect(run.calls).not.toContain(" -F ");
		expect(run.calls).toContain("-C DOCKER-USER -i alchemy0 -j ALCHEMY-EGRESS");
		expect(runFilterEgress({ allowSmtp: true }).restore).not.toContain(
			"--dports 25,465,587"
		);
	});

	test("egress script fails when the restore or the bridge jump fails", () => {
		const restoreFailed = runFilterEgress({ restoreFails: true });
		expect(restoreFailed.exitCode).toBe(1);
		// Nothing is attached to chains that were never committed.
		expect(restoreFailed.calls).not.toContain("-I DOCKER-USER");
		expect(runFilterEgress({ jumpPresent: false }).exitCode).toBe(1);
	});
});

describe.skipIf(!POSIX_HOST)(
	"SNAT of game egress to the Floating IP on a host (v6 H1)",
	() => {
		test("with the key: one SNAT rule, jumped first, idempotent across runs", () => {
			const run = runSnatEgress({
				addresses: [FLOATING_IPV4],
				snat: FLOATING_IPV4,
			});
			expect(run.exitCode).toBe(0);
			expect(run.chain).toEqual([SNAT_RULE]);
			expect(run.postrouting).toEqual([SNAT_JUMP, DOCKER_MASQUERADE]);
			expect(run.output).toContain(`snat: to ${FLOATING_IPV4}`);
			expect(run.rerun()).toBe(0);
			expect(readLines(run.state.postrouting)).toEqual([
				SNAT_JUMP,
				DOCKER_MASQUERADE,
			]);
			expect(readLines(run.state.chain)).toEqual([SNAT_RULE]);
		});

		test("a jump behind MASQUERADE (or duplicated) moves back to the top", () => {
			const run = runSnatEgress({
				addresses: [FLOATING_IPV4],
				chain: [SNAT_RULE],
				postrouting: [DOCKER_MASQUERADE, SNAT_JUMP, SNAT_JUMP],
				snat: FLOATING_IPV4,
			});
			expect(run.exitCode).toBe(0);
			expect(run.postrouting).toEqual([SNAT_JUMP, DOCKER_MASQUERADE]);
		});

		test("without the key the chain and its jump are removed", () => {
			const run = runSnatEgress({
				chain: [SNAT_RULE],
				postrouting: [SNAT_JUMP, DOCKER_MASQUERADE],
			});
			expect(run.exitCode).toBe(0);
			expect(run.chain).toBeNull();
			expect(run.postrouting).toEqual([DOCKER_MASQUERADE]);
			expect(run.output).toContain("snat: off");
		});

		test("a Floating IP that is not on the interface leaves SNAT off without failing the unit", () => {
			const run = runSnatEgress({
				addresses: ["198.51.100.2"],
				chain: [SNAT_RULE],
				postrouting: [SNAT_JUMP, DOCKER_MASQUERADE],
				snat: FLOATING_IPV4,
			});
			// The agent launcher only needs the filter policy; SNAT shows up as
			// "missing" in the agent's report instead.
			expect(run.exitCode).toBe(0);
			expect(run.chain).toBeNull();
			expect(run.postrouting).toEqual([DOCKER_MASQUERADE]);
			expect(run.output).toContain("is not on any interface");
			expect(run.output).toContain("snat: failed");
		});

		test("an invalid key or a failing nat restore never installs a jump", () => {
			const invalid = runSnatEgress({
				addresses: [FLOATING_IPV4],
				snat: "203.0.113.7 -j ACCEPT",
			});
			expect(invalid.exitCode).toBe(0);
			expect(invalid.postrouting).toEqual([DOCKER_MASQUERADE]);
			expect(invalid.output).toContain("is not an IPv4 address");
			const failed = runSnatEgress({
				addresses: [FLOATING_IPV4],
				natRestoreFails: true,
				snat: FLOATING_IPV4,
			});
			expect(failed.exitCode).toBe(0);
			expect(failed.postrouting).toEqual([DOCKER_MASQUERADE]);
			expect(failed.output).toContain("snat: failed");
		});
	}
);
