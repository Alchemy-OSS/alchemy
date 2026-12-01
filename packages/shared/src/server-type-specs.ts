/**
 * Size of the Hetzner server types a plan can run on outside its main
 * type. Hetzner's US locations (Ashburn, Hillsboro) sell only the first
 * Regular Performance CPX generation, whose sizes differ from the current
 * one, so each plan there runs on the smallest first generation type with
 * at least the plan's vCPUs and memory ({@link smallestServerTypeFor}).
 *
 * Source: Hetzner Cloud API `GET /v1/server_types`, read 2026-11-28
 * (pricing sheet `hetzner-api-prices-2026-11-28.md`). `diskGb` is the
 * local system disk (operating system and container images); game data
 * lives on the plan's Volume, which has the same size in every location.
 */

export interface ServerTypeSpec {
	/** Local NVMe system disk. */
	diskGb: number;
	memoryMb: number;
	vcpu: number;
}

/** The first CPX generation, the only shared vCPU types sold in the US. */
export const FIRST_GEN_CPX_SPECS: Readonly<Record<string, ServerTypeSpec>> = {
	cpx11: { diskGb: 40, memoryMb: 2048, vcpu: 2 },
	cpx21: { diskGb: 80, memoryMb: 4096, vcpu: 3 },
	cpx31: { diskGb: 160, memoryMb: 8192, vcpu: 4 },
	cpx41: { diskGb: 240, memoryMb: 16_384, vcpu: 8 },
	cpx51: { diskGb: 360, memoryMb: 32_768, vcpu: 16 },
};

/** The spec of a type in {@link FIRST_GEN_CPX_SPECS}, or undefined. */
export function serverTypeSpec(type: string): ServerTypeSpec | undefined {
	return FIRST_GEN_CPX_SPECS[type];
}

/**
 * The smallest type in `specs` (fewest vCPUs, then least memory) with at
 * least `need.vcpu` vCPUs and `need.memoryMb` memory; undefined when none
 * is big enough. The system disk is not compared: game data is on the
 * Volume, and no first generation type matches the largest current disk.
 */
export function smallestServerTypeFor(
	need: Pick<ServerTypeSpec, "memoryMb" | "vcpu">,
	specs: Readonly<Record<string, ServerTypeSpec>> = FIRST_GEN_CPX_SPECS
): string | undefined {
	const fitting = Object.entries(specs).filter(
		([, spec]) => spec.vcpu >= need.vcpu && spec.memoryMb >= need.memoryMb
	);
	fitting.sort(([, a], [, b]) => a.vcpu - b.vcpu || a.memoryMb - b.memoryMb);
	return fitting[0]?.[0];
}
