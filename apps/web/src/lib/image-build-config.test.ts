import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ADDED = /^const add = (".*");$/m;
const ANCHOR = /\["apps\/web\/next\.config\.ts", "(.+)"\]/;
const EXPERIMENTAL = /^\texperimental:/gm;

const root = path.join(import.meta.dir, "../../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/** What the live image's build adds to next.config.ts, and after which line. */
function imagePatch(): { add: string; anchor: string } {
	const dockerfile = read("infra/titan-tf/platform.Dockerfile");
	const add = dockerfile.match(ADDED)?.[1];
	const anchor = dockerfile.match(ANCHOR)?.[1];
	if (!(add && anchor)) {
		throw new Error("The image's build no longer patches next.config.ts");
	}
	return { add: JSON.parse(add) as string, anchor };
}

// #130: the image's `experimental` key replaced the one in the config, so the
// live site went without the inlined styles that every other build had.
test("the live image's build keeps the inlined styles", () => {
	const { add, anchor } = imagePatch();
	const config = read("apps/web/next.config.ts");
	expect(config.split(anchor)).toHaveLength(2);
	const patched = config.replace(anchor, anchor + add);
	const object = patched.slice(
		patched.indexOf("const nextConfig"),
		patched.indexOf("export default")
	);
	expect(object.match(EXPERIMENTAL)).toHaveLength(1);
	expect(patched.slice(patched.indexOf("export default"))).toContain(
		"experimental: { ...nextConfig.experimental, inlineCss: true }"
	);
});
