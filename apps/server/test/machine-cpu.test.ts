import { describe, expect, test } from "bun:test";
import { toGameServerDto } from "@alchemy/db/dto";
import { GameServerDtoSchema } from "@alchemy/shared/api";
import { cpuLabel } from "@alchemy/shared/cpu-label";
import { planInLocation } from "@alchemy/shared/location-prices";
import { PLANS } from "@alchemy/shared/plans";

const dtoOf = (fields: Record<string, unknown> = {}) =>
	toGameServerDto({
		_id: { toString: () => "s1" },
		agentConnected: true,
		autoHibernate: { enabled: false, idleMinutes: 60 },
		billing: { mode: "subscription" },
		createdAt: new Date(0),
		customDomains: [],
		gameId: "minecraft-java",
		ipv4: "1.2.3.4",
		localPort: null,
		location: "southeastasia",
		name: "x",
		planId: "spark",
		slug: "mc-abc123",
		status: "active",
		updatedAt: new Date(0),
		variables: new Map(),
		...fields,
	} as never);

/** What the panel header says of the server. */
const label = (dto: ReturnType<typeof dtoOf>) =>
	cpuLabel(planInLocation(PLANS[dto.planId], dto.location), dto.cpu);

describe("the CPU of a server's own machine (issue #113)", () => {
	test("a record that names no machine follows the plan's size", () => {
		const dto = dtoOf();
		expect("cpu" in dto).toBe(false);
		expect("capacityTier" in dto).toBe(false);
		expect(label(dto)).toBe("2 vCPU");
	});

	test("a Value server moved to a B size says shared", () => {
		const value = (size: string) =>
			dtoOf({
				capacityTier: "value",
				valueCapacity: {
					evictedAt: null,
					evictions: 0,
					size,
					source: "azure-regular",
				},
			});
		const moved = value("Standard_B2als_v2");
		expect(moved.capacityTier).toBe("value");
		expect(moved.cpu).toEqual({ shared: true, vcpu: 2 });
		expect(label(moved)).toBe("2 shared vCPU");
		expect(label(value("Standard_D2als_v6"))).toBe("2 vCPU");
	});

	test("an operator's server says what its chosen size is", () => {
		const chosen = (size: string, vcpu?: number) =>
			dtoOf({
				complimentary: {
					createdAt: new Date(0),
					createdBy: "op@example.com",
					provider: "azure",
					region: "southeastasia",
					size,
					vcpu,
				},
			});
		expect(label(chosen("Standard_B2s"))).toBe("2 shared vCPU");
		expect(label(chosen("Standard_D4as_v6", 4))).toBe("4 vCPU");
	});

	test("a server on a paid host says shared, without naming the host", () => {
		const hosted = (provider: string) =>
			dtoOf({ host: { location: "x", placedAt: new Date(0), provider } });
		for (const provider of ["hetzner-cloud", "ovh-vps"]) {
			const dto = hosted(provider);
			expect(dto.cpu).toEqual({ shared: true });
			expect(label(dto)).toBe("2 shared vCPU");
		}
	});

	test("the field is optional and passes the contract", () => {
		const { cpu } = GameServerDtoSchema.shape;
		expect(cpu.parse(undefined)).toBeUndefined();
		expect(cpu.parse({ shared: true, vcpu: 2 })).toEqual({
			shared: true,
			vcpu: 2,
		});
	});
});
