/**
 * Deploy workflow hardening (security audit 2026-11-27, item 7):
 * `.github/workflows/platform.yml` deploys only from main, takes the stage
 * as a choice, never pastes an input into a shell line and keeps production
 * secrets off the job env. Also v6 CI-2/CI-3: every owned workflow runs on
 * ubuntu-24.04 with actions on their Node 24 majors, and the scheduled checks.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { YAML } from "bun";

interface Step {
	env?: Record<string, string>;
	if?: string;
	name?: string;
	run?: string;
	uses?: string;
}

interface Job {
	env?: Record<string, string>;
	environment?: string;
	if?: string;
	needs?: string;
	steps: Step[];
}

interface DispatchInput {
	default?: unknown;
	options?: string[];
	type?: string;
}

interface Workflow {
	jobs: { check: Job; deploy: Job };
	on: {
		workflow_dispatch: {
			inputs: { action: DispatchInput; stage: DispatchInput };
		};
	};
	permissions: Record<string, string>;
}

const repoRoot = resolve(import.meta.dir, "../../..");
const text = readFileSync(
	join(repoRoot, ".github/workflows/platform.yml"),
	"utf8"
);
const workflow = YAML.parse(text) as Workflow;
const { check, deploy } = workflow.jobs;

const WORKFLOWS = [
	"platform.yml",
	"platform-scheduled.yml",
	"docs.yml",
	"image-digests.yml",
	"dependency-graph.yml",
] as const;
/** `uses: owner/action@<sha> # vX.Y.Z` (#91: pinned by full commit SHA). */
const USES = /^\s*-?\s*uses:\s*([^@\s]+)@(\S+)(?:[ \t]+#[ \t]*(\S+))?/gm;
const FULL_SHA = /^[0-9a-f]{40}$/;
const TRAILING_SHA = /@[0-9a-f]{40}$/;
/** A pinned `uses` without its SHA, for comparing step lists. */
const unpinned = (uses: string) => uses.replace(TRAILING_SHA, "@<sha>");
const RUNS_ON = /^\s*runs-on:\s*(\S+)/gm;
const CRON = /- cron: "([^"]+)"/g;
const READ_ONLY = /read-only/i;
const HCLOUD_TOKEN_SECRET = /HCLOUD_TOKEN: \$\{\{ secrets\.HCLOUD_TOKEN \}\}/;
const SECRET_EXPRESSION = /\$\{\{[^}]*\bsecrets\./;
const EXPRESSION = "${{";
/** A GitHub Actions expression: `expr("secrets.X")`. */
const expr = (inner: string): string => `${EXPRESSION} ${inner} }}`;
const ALCHEMY_STEP = `alchemy ${expr("github.event.inputs.action")}`;
const secretNames = (env: Record<string, string> | undefined): string[] =>
	Object.entries(env ?? {})
		.filter(([, value]) => SECRET_EXPRESSION.test(String(value)))
		.map(([name]) => name);
const stepNamed = (name: string): Step => {
	const found = deploy.steps.find((step) => step.name === name);
	if (!found) {
		throw new Error(`no deploy step named "${name}"`);
	}
	return found;
};

describe("platform.yml deploy hardening", () => {
	test("stage and action are choices with the known values", () => {
		const { action, stage } = workflow.on.workflow_dispatch.inputs;
		expect(stage.type).toBe("choice");
		expect(stage.options).toEqual(["prod", "staging"]);
		expect(stage.default).toBe("prod");
		expect(action.type).toBe("choice");
		expect(action.options).toEqual(["deploy", "destroy"]);
	});

	test("the deploy job runs only on a dispatch from main", () => {
		expect(deploy.if).toBe(
			"github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'"
		);
		expect(deploy.needs).toBe("check");
		expect(workflow.permissions).toEqual({ contents: "read" });
	});

	test("no expression is pasted into a shell line", () => {
		for (const job of [check, deploy]) {
			for (const step of job.steps) {
				expect(step.run ?? "").not.toContain(EXPRESSION);
			}
		}
		const alchemy = stepNamed(ALCHEMY_STEP);
		expect(alchemy.run).toContain('"$ACTION"');
		expect(alchemy.run).toContain('--stage "$STAGE"');
		expect(alchemy.env?.ACTION).toBe(expr("github.event.inputs.action"));
		expect(alchemy.env?.STAGE).toBe(expr("github.event.inputs.stage"));
		expect(stepNamed("alchemy deploy CustomerBase").run).toContain(
			'--stage "$STAGE"'
		);
	});

	test("the inputs are validated before anything is installed", () => {
		const names = deploy.steps.map((step) => step.name ?? step.run);
		const validate = stepNamed("Validate inputs");
		expect(names.indexOf("Validate inputs")).toBeLessThan(
			names.indexOf("bun install --frozen-lockfile")
		);
		expect(validate.run).toContain("deploy|destroy) ;;");
		expect(validate.run).toContain("prod|staging) ;;");
		expect(secretNames(validate.env)).toEqual([]);
	});

	test("no secret sits in the job env; only the steps that need one get it", () => {
		expect(secretNames(deploy.env)).toEqual([]);
		const withSecrets = deploy.steps
			.filter((step) => secretNames(step.env).length > 0)
			.map((step) => step.name);
		expect(withSecrets).toEqual([
			"Unit economics (live Hetzner prices, >= 10% margin)",
			"Availability preflight (EU stock)",
			ALCHEMY_STEP,
			"alchemy deploy CustomerBase",
			"Heal shared game Firewalls",
		]);
		// The checks and the heal script only get a Hetzner token.
		for (const name of [
			"Unit economics (live Hetzner prices, >= 10% margin)",
			"Availability preflight (EU stock)",
			"Heal shared game Firewalls",
		]) {
			expect(secretNames(stepNamed(name).env)).toEqual(["HCLOUD_TOKEN"]);
		}
		expect(
			secretNames(stepNamed("alchemy deploy CustomerBase").env).sort()
		).toEqual([
			"ALCHEMY_STATE_URL",
			"HCLOUD_TOKEN",
			"PLATFORM_HCLOUD_TOKEN",
			"WAKER_TOKEN",
		]);
	});

	test("the Platform step still gets every secret the stack reads", () => {
		const { env } = stepNamed(ALCHEMY_STEP);
		for (const name of [
			"ADMIN_TOKEN",
			"ALCHEMY_STATE_URL",
			"ANTHROPIC_API_KEY",
			"AXIOM_TOKEN",
			"BACKUP_S3_ACCESS_KEY_ID",
			"BACKUP_S3_SECRET_ACCESS_KEY",
			"BETTER_AUTH_SECRET",
			"BETTER_AUTH_SECRETS",
			"CF_API_KEY",
			"DATABASE_URL",
			"GOOGLE_GENERATIVE_AI_API_KEY",
			"HCLOUD_TOKEN",
			"METRICS_TOKEN",
			"OPENROUTER_API_KEY",
			"OPS_ALERT_WEBHOOK_URL",
			"OTEL_EXPORTER_OTLP_HEADERS",
			"PLATFORM_BACKUP_PASSWORD",
			"PLATFORM_BACKUP_S3_ACCESS_KEY_ID",
			"PLATFORM_BACKUP_S3_SECRET_ACCESS_KEY",
			"PLATFORM_GIT_TOKEN",
			"POLAR_ACCESS_TOKEN",
			"POLAR_PRODUCTS",
			"POLAR_WEBHOOK_SECRET",
			"PROVISIONER_HCLOUD_TOKEN",
			"RESEND_API_KEY",
			"SENTRY_DSN",
			"TURNSTILE_SECRET_KEY",
			"USESEND_API_KEY",
			"WAKER_TOKEN",
			"WAKER_TOKEN_PREVIOUS",
		]) {
			expect(env?.[name]).toBe(expr(`secrets.${name}`));
		}
		expect(env?.PLATFORM_HCLOUD_TOKEN).toBe(expr("secrets.HCLOUD_TOKEN"));
	});

	test("the check job is unchanged: no environment, no secrets", () => {
		expect(check.environment).toBeUndefined();
		expect(check.env).toBeUndefined();
		expect(check.if).toBeUndefined();
		expect(
			check.steps.map(
				(step) => step.name ?? (step.uses && unpinned(step.uses)) ?? step.run
			)
		).toEqual([
			"actions/checkout@<sha>",
			"oven-sh/setup-bun@<sha>",
			"bun install --frozen-lockfile",
			"Typecheck infra (and scripts/)",
			"Test infra",
			"Typecheck waker",
			"Test waker",
			"Test scripts",
			"Unit economics (committed snapshot)",
			"Lint infra, waker and scripts",
		]);
		for (const step of check.steps) {
			expect(secretNames(step.env)).toEqual([]);
		}
	});
});

describe("CI-2/CI-3: owned workflows", () => {
	const read = (file: string) =>
		readFileSync(join(repoRoot, ".github/workflows", file), "utf8");
	/** Node 24 majors (each action.yml declares `using: node24`, verified 2026-10-25). */
	const allowed: Record<string, string> = {
		"actions/cache": "v6",
		"actions/checkout": "v7",
		"actions/setup-node": "v7",
		"actions/upload-artifact": "v7",
		"oven-sh/setup-bun": "v2",
		"peter-evans/create-pull-request": "v8",
	};

	test("every job runs on ubuntu-24.04 and every action is pinned to a commit of its Node 24 major", () => {
		for (const file of WORKFLOWS) {
			const source = read(file);
			const runners = [...source.matchAll(RUNS_ON)].map((match) => match[1]);
			expect(runners.length).toBeGreaterThan(0);
			for (const runner of runners) {
				expect(`${file}: ${runner}`).toBe(`${file}: ubuntu-24.04`);
			}
			const uses = [...source.matchAll(USES)];
			expect(uses.length).toBeGreaterThan(0);
			for (const [, action, ref, release] of uses) {
				expect(
					`${file}: ${action}@${FULL_SHA.test(ref ?? "") ? "<sha>" : ref}`
				).toBe(`${file}: ${action}@<sha>`);
				const major = allowed[action ?? ""] ?? "unexpected";
				expect(`${file}: ${action} ${release?.split(".")[0]}`).toBe(
					`${file}: ${action} ${major}`
				);
			}
		}
	});

	test("platform-scheduled: daily preflight, weekly unit economics, ops-alert issues", () => {
		const source = read("platform-scheduled.yml");
		const crons = [...source.matchAll(CRON)].map((match) => match[1]);
		expect(crons).toEqual(["37 4 * * *", "41 4 * * 1"]);
		expect(source).toContain("workflow_dispatch:");
		const preflight = source.slice(
			source.indexOf("  hetzner-preflight:"),
			source.indexOf("  check-unit-economics:")
		);
		const economics = source.slice(source.indexOf("  check-unit-economics:"));
		expect(preflight).toContain("github.event.schedule == '37 4 * * *'");
		expect(preflight).toContain("bun scripts/hetzner-preflight.ts");
		expect(economics).toContain("github.event.schedule == '41 4 * * 1'");
		expect(economics).toContain("bun scripts/check-unit-economics.ts");
		expect(economics).not.toContain("--snapshot");
		for (const job of [preflight, economics]) {
			expect(job).toContain("environment: platform");
			expect(job).toMatch(HCLOUD_TOKEN_SECRET);
			expect(job).toContain("issues: write");
			expect(job).toContain(
				'bash scripts/ops-alert-issue.sh "$CHECK" "$EXIT_CODE" check.log'
			);
			// The issue step runs on failure too, then the job fails.
			expect(job).toContain("if: always()");
			expect(job).toContain("if: steps.check.outputs.exit_code != '0'");
		}
		expect(source).toMatch(READ_ONLY);
		// The workflow-level token stays read-only.
		expect(source).toContain("permissions:\n  contents: read\n");
	});
});
