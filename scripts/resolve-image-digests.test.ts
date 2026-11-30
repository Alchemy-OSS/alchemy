import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
	JAVA_RUNTIME_LIST,
	JAVA_RUNTIMES,
} from "../packages/shared/src/java-runtime";
import {
	applyUpdates,
	JAVA_RUNTIME_FILE,
	planUpdates,
} from "./resolve-image-digests";

// pt-java: the digest script also bumps the Java runtimes in java-runtime.ts.
// The existing resolver tests are in packages/infra/test/v3-scripts.test.ts.

const index = JSON.stringify({
	manifests: [{ platform: { architecture: "amd64", os: "linux" } }],
	mediaType: "application/vnd.oci.image.index.v1+json",
});
const indexDigest = `sha256:${createHash("sha256").update(index).digest("hex")}`;

/** A registry that answers every manifest with `index` (no auth). */
const fakeFetch = (input: string) => {
	expect(input).toStartWith(
		"https://registry-1.docker.io/v2/itzg/minecraft-server/manifests/java"
	);
	return Promise.resolve(
		new Response(index, { headers: { "docker-content-digest": indexDigest } })
	);
};

describe("image digest resolver: Java runtimes (pt-java)", () => {
	test("every Java runtime resolves from its tag and rewrites only its own line", async () => {
		const source = readFileSync(JAVA_RUNTIME_FILE, "utf8");
		const updates = await planUpdates(JAVA_RUNTIME_LIST, fakeFetch);
		expect(updates.map((update) => update.gameId)).toEqual(
			JAVA_RUNTIME_LIST.map((runtime) => runtime.id)
		);
		for (const update of updates) {
			expect(update.image).toBe(`itzg/minecraft-server@${indexDigest}`);
		}
		const java17 = updates.filter((update) => update.gameId === "java17");
		const next = applyUpdates(source, java17);
		expect(next).toContain(
			`"itzg/minecraft-server@${indexDigest}",\n\t\timageTag: "itzg/minecraft-server:java17"`
		);
		// The other runtimes keep their digests.
		for (const runtime of JAVA_RUNTIME_LIST) {
			if (runtime.id !== "java17") {
				expect(next).toContain(`"${runtime.image}"`);
			}
		}
		expect(next).not.toContain(`"${JAVA_RUNTIMES.java17.image}"`);
		// Applying every update touches exactly one line per runtime.
		const all = applyUpdates(source, updates);
		expect(all.split(indexDigest).length - 1).toBe(JAVA_RUNTIME_LIST.length);
	});

	test("the file on disk is the one the shared package reads", () => {
		const source = readFileSync(JAVA_RUNTIME_FILE, "utf8");
		for (const runtime of JAVA_RUNTIME_LIST) {
			expect(source).toContain(`"${runtime.image}"`);
		}
	});
});
