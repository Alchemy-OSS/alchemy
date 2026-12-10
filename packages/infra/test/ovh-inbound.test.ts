import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	EVERYONE_IPV4,
	OVH_INBOUND_CHAIN,
	OVH_INBOUND_SCRIPT_PATH,
	OVH_INBOUND_UNIT,
	type OvhInboundRule,
	ovhInboundRulesV4,
	ovhInboundRulesV6,
	ovhInboundScript,
	ovhInboundSection,
} from "../src/ovh-inbound";
import { bashSandbox, shellPath } from "./bash-sandbox";

/**
 * The inbound filter of an OVH VM (OVH has no network firewall): default
 * drop, a node's ports from the gateway on IPv4 only, a game's ports from
 * everyone on IPv4 and IPv6, never SSH or ICMP echo; the script fails
 * closed and is in place before Docker publishes a port.
 */

const GATEWAY = "198.51.100.7/32";
const NODE_RULE: OvhInboundRule = {
	ipv6Everyone: false,
	port: 7980,
	protocol: "tcp",
	sources: [GATEWAY],
};
const GAME_RULE: OvhInboundRule = {
	ipv6Everyone: true,
	port: 25_565,
	protocol: "tcp",
	sources: [EVERYONE_IPV4],
};
const C = OVH_INBOUND_CHAIN;
const ICMP_V4 = /-p icmp\b/;
const BASH_TIMEOUT_MS = 30_000;

describe("OVH inbound rules", () => {
	test("a node port: IPv4 from the gateway only, nothing on IPv6", () => {
		expect(ovhInboundRulesV4([NODE_RULE])).toEqual([
			`-A ${C} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN`,
			`-A ${C} -p udp --sport 67 --dport 68 -j RETURN`,
			`-A ${C} -p tcp -m conntrack --ctorigdstport 7980 -s ${GATEWAY} -j RETURN`,
			`-A ${C} -j DROP`,
		]);
		const v6 = ovhInboundRulesV6([NODE_RULE]);
		expect(v6.join("\n")).not.toContain("7980");
		expect(v6.at(-1)).toBe(`-A ${C} -j DROP`);
	});

	test("a game port: everyone on IPv4 and IPv6", () => {
		const open = `-A ${C} -p tcp -m conntrack --ctorigdstport 25565 -j RETURN`;
		expect(ovhInboundRulesV4([GAME_RULE])).toContain(open);
		expect(ovhInboundRulesV6([GAME_RULE])).toContain(open);
	});

	test("IPv6 accepts only link-local discovery and DHCPv6 besides the ports", () => {
		const v6 = ovhInboundRulesV6([]);
		const icmp = v6.filter((line) => line.includes("ipv6-icmp"));
		expect(icmp).toHaveLength(4);
		for (const line of icmp) {
			expect(line).toContain("--hl-eq 255");
		}
		expect(v6).toContain(`-A ${C} -p udp --sport 547 --dport 546 -j RETURN`);
	});

	test("no SSH, no ICMP echo, and the chain always ends in DROP", () => {
		for (const lines of [
			ovhInboundRulesV4([NODE_RULE, GAME_RULE]),
			ovhInboundRulesV6([NODE_RULE, GAME_RULE]),
		]) {
			const text = lines.join("\n");
			expect(text).not.toContain("echo-request");
			expect(text).not.toContain("--ctorigdstport 22 ");
			expect(text).not.toMatch(ICMP_V4);
			expect(lines.at(-1)).toBe(`-A ${C} -j DROP`);
		}
	});

	test("refuses malformed rules and IPv6 wider than IPv4", () => {
		const bad: OvhInboundRule[] = [
			{ ...NODE_RULE, port: 0 },
			{ ...NODE_RULE, port: 70_000 },
			{ ...NODE_RULE, protocol: "icmp" as "tcp" },
			{ ...NODE_RULE, sources: ["::/0"] },
			{ ...NODE_RULE, sources: ["198.51.100.7/33"] },
			{ ...NODE_RULE, sources: ["1.2.3.4; reboot"] },
			{ ...NODE_RULE, ipv6Everyone: true },
		];
		for (const rule of bad) {
			expect(() => ovhInboundRulesV4([rule])).toThrow();
			expect(() => ovhInboundRulesV6([rule])).toThrow();
		}
	});
});

describe("ovhInboundSection", () => {
	test("installs the script, applies it and enables the unit Docker requires", () => {
		const section = ovhInboundSection([NODE_RULE]);
		expect(section).toContain(`cat > ${OVH_INBOUND_SCRIPT_PATH}`);
		const applied = section.indexOf(`if ! ${OVH_INBOUND_SCRIPT_PATH}; then`);
		expect(applied).toBeGreaterThan(-1);
		expect(applied).toBeLessThan(
			section.indexOf(`systemctl enable ${OVH_INBOUND_UNIT}`)
		);
		expect(section).toContain("Before=docker.service");
		expect(section).toContain("RequiredBy=docker.service");
		expect(section).toContain(`ExecStart=${OVH_INBOUND_SCRIPT_PATH}`);
	});
});

describe("ovhInboundScript under bash", () => {
	const world = (options: { restoreFails?: boolean; route?: boolean } = {}) => {
		const box = bashSandbox();
		const calls = shellPath(box.calls);
		const dir = shellPath(box.dir);
		box.stub(
			"ip",
			options.route === false
				? "exit 0"
				: 'echo "default via 203.0.113.1 dev ens3 proto dhcp metric 100"'
		);
		for (const tool of ["iptables", "ip6tables"]) {
			box.stub(
				tool,
				`echo "${tool} $*" >> "${calls}"
case "$*" in
  "-w -nL DOCKER-USER") exit 1 ;;
  *" -C "*) exit 1 ;;
esac
exit 0`
			);
			box.stub(
				`${tool}-restore`,
				`cat > "${dir}/${tool}.rules"
echo "${tool}-restore $*" >> "${calls}"
exit ${options.restoreFails ? 1 : 0}`
			);
		}
		const rules = (tool: string) =>
			readFileSync(join(box.dir, `${tool}.rules`), "utf8");
		return { box, rules };
	};

	test(
		"loads both chains and jumps from INPUT and a DOCKER-USER made before Docker",
		() => {
			const { box, rules } = world();
			const run = box.run(ovhInboundScript([NODE_RULE]));
			expect(run.exitCode).toBe(0);
			for (const tool of ["iptables", "ip6tables"]) {
				expect(run.calls).toContain(`${tool}-restore -w --noflush`);
				expect(run.calls).toContain(`${tool} -w -N DOCKER-USER`);
				expect(run.calls).toContain(`${tool} -w -I INPUT 1 -i ens3 -j ${C}`);
				expect(run.calls).toContain(
					`${tool} -w -I DOCKER-USER 1 -i ens3 -j ${C}`
				);
				expect(rules(tool)).toContain(`-A ${C} -j DROP`);
			}
			expect(rules("iptables")).toContain(`-s ${GATEWAY}`);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"fails closed: no jump when the rules do not load, nothing without a route",
		() => {
			const failed = world({ restoreFails: true }).box.run(
				ovhInboundScript([NODE_RULE])
			);
			expect(failed.exitCode).toBe(1);
			expect(failed.calls.some((line) => line.includes(" -I "))).toBe(false);
			const noRoute = world({ route: false }).box.run(
				ovhInboundScript([NODE_RULE])
			);
			expect(noRoute.exitCode).toBe(1);
			expect(noRoute.calls).toEqual([]);
		},
		BASH_TIMEOUT_MS
	);
});
