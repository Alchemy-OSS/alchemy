import { expect, it } from "bun:test";

import { replacementMemory } from "../src/provisioner/replacement-memory";

it("tells the owner that extra memory is not on a replacement machine (#234)", () => {
	expect(replacementMemory({})).toBe("with the same memory");
	expect(replacementMemory({ planAddons: { extraMemoryGb: 2 } })).toContain(
		"extra memory is not billed"
	);
});
