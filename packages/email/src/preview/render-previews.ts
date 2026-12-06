/**
 * Writes every sample email as `<name>.html`, `<name>.txt` and an
 * `index.json` (name and subject) to the folder given as the first argument,
 * for screenshots and review:
 *
 *   bun run preview ./preview-out
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { EMAIL_SAMPLES } from "./samples";

const [, , outDir] = process.argv;
if (!outDir) {
	console.error("Usage: bun src/preview/render-previews.ts <output folder>");
	process.exit(1);
}
const target = resolve(outDir);
await mkdir(target, { recursive: true });
const index = await Promise.all(
	EMAIL_SAMPLES.map(async (sample) => {
		const email = await sample.render();
		await writeFile(join(target, `${sample.name}.html`), email.html);
		await writeFile(join(target, `${sample.name}.txt`), email.text);
		return { name: sample.name, subject: email.subject };
	})
);
await writeFile(join(target, "index.json"), JSON.stringify(index, null, 2));
console.info(`Wrote ${index.length} emails to ${target}`);
