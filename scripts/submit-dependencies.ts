/**
 * Sends every npm package pinned in bun.lock to GitHub's dependency graph,
 * so Dependabot alerts cover what we really install. GitHub reads the
 * package.json files on its own but not bun.lock, which left about 2,000
 * locked packages unseen (#47).
 *
 * Runs in .github/workflows/dependency-graph.yml with the workflow's
 * GITHUB_TOKEN (contents: write). `bun scripts/submit-dependencies.ts --print`
 * prints the package list without sending it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const TRAILING_COMMA = /,(\s*[}\]])/g;
/** Registry versions only: workspace:, github:, file: and link: entries are ours or not on npm. */
const NPM_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$/;
const DEPENDENCY_FIELDS = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;

type Workspace = Partial<
	Record<(typeof DEPENDENCY_FIELDS)[number], Record<string, string>>
>;

interface BunLock {
	packages: Record<string, unknown[]>;
	workspaces: Record<string, Workspace>;
}

export interface ResolvedPackage {
	package_url: string;
	relationship: "direct" | "indirect";
}

/** bun.lock is JSON with trailing commas. */
export function parseBunLock(text: string): BunLock {
	const parsed = JSON.parse(
		text.replace(TRAILING_COMMA, "$1")
	) as Partial<BunLock>;
	return {
		packages: parsed.packages ?? {},
		workspaces: parsed.workspaces ?? {},
	};
}

/** "@scope/name@1.2.3" to "pkg:npm/%40scope/name@1.2.3"; null when not a registry version. */
export function npmPurl(spec: string): string | null {
	const at = spec.lastIndexOf("@");
	if (at <= 0) {
		return null;
	}
	const name = spec.slice(0, at);
	const version = spec.slice(at + 1);
	if (!NPM_VERSION.test(version)) {
		return null;
	}
	const encoded = name.startsWith("@") ? `%40${name.slice(1)}` : name;
	return `pkg:npm/${encoded}@${version}`;
}

/** Every registry package in the lockfile, keyed by package URL. */
export function resolvedPackages(
	lock: BunLock
): Record<string, ResolvedPackage> {
	const direct = new Set<string>();
	for (const workspace of Object.values(lock.workspaces)) {
		for (const field of DEPENDENCY_FIELDS) {
			for (const name of Object.keys(workspace[field] ?? {})) {
				direct.add(name);
			}
		}
	}
	const resolved: Record<string, ResolvedPackage> = {};
	for (const [key, entry] of Object.entries(lock.packages)) {
		const [spec] = entry;
		const url = typeof spec === "string" ? npmPurl(spec) : null;
		if (!url) {
			continue;
		}
		const relationship = direct.has(key) ? "direct" : "indirect";
		// The same version can sit at several paths; direct wins.
		if (resolved[url]?.relationship !== "direct") {
			resolved[url] = { package_url: url, relationship };
		}
	}
	return resolved;
}

function env(name: string): string {
	const value = process.env[name];
	if (!value) {
		throw new Error(`${name} is not set (run inside GitHub Actions)`);
	}
	return value;
}

async function main(): Promise<void> {
	const root = join(import.meta.dir, "..");
	const resolved = resolvedPackages(
		parseBunLock(readFileSync(join(root, "bun.lock"), "utf8"))
	);
	const count = Object.keys(resolved).length;
	if (process.argv.includes("--print")) {
		for (const url of Object.keys(resolved).sort()) {
			console.log(url);
		}
		console.log(`${count} packages`);
		return;
	}
	const snapshot = {
		detector: {
			name: "alchemy-bun-lock",
			url: `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/blob/main/scripts/submit-dependencies.ts`,
			version: "1",
		},
		job: {
			correlator: `${env("GITHUB_WORKFLOW")}-bun-lock`,
			id: env("GITHUB_RUN_ID"),
		},
		manifests: {
			"bun.lock": {
				file: { source_location: "bun.lock" },
				name: "bun.lock",
				resolved,
			},
		},
		ref: env("GITHUB_REF"),
		scanned: new Date().toISOString(),
		sha: env("GITHUB_SHA"),
		version: 0,
	};
	const response = await fetch(
		`${env("GITHUB_API_URL")}/repos/${env("GITHUB_REPOSITORY")}/dependency-graph/snapshots`,
		{
			body: JSON.stringify(snapshot),
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${env("GITHUB_TOKEN")}`,
				"content-type": "application/json",
				"x-github-api-version": "2022-11-28",
			},
			method: "POST",
		}
	);
	const body = await response.text();
	if (!response.ok) {
		throw new Error(`snapshot refused: HTTP ${response.status} ${body}`);
	}
	console.log(`sent ${count} packages from bun.lock: ${body}`);
}

if (import.meta.main) {
	await main();
}
