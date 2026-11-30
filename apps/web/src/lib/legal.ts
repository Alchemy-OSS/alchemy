import {
	LEGAL_DOCUMENTS,
	LEGAL_PROCESSORS,
	type LegalConfig,
	type LegalDocumentId,
	LegalDocumentIdSchema,
	legalConfigFromEnv,
	missingLegalPlaceholders,
	renderLegalTemplate,
	showLegalTemplateBanner,
} from "@alchemy/shared/legal";

import { LEGAL_TEMPLATES, type LegalSection } from "@/lib/legal-templates";

/** Legal pages (v5 B6): templates filled from `LEGAL_*` env vars. */

export interface LegalPageView {
	/** Show the "template, review with counsel" banner. */
	banner: boolean;
	id: LegalDocumentId;
	/** Placeholders still unset (shown to operators outside production). */
	missing: string[];
	processors: readonly { name: string; purpose: string }[];
	sections: LegalSection[];
	summary: string;
	title: string;
	version: string;
}

/** The placeholder values of this deployment (server side). */
export function legalConfig(
	env: Record<string, string | undefined> = process.env
): LegalConfig {
	return legalConfigFromEnv(env);
}

/** A document id from a route param, or null for an unknown page. */
export function parseLegalDocumentId(value: string): LegalDocumentId | null {
	const parsed = LegalDocumentIdSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

function renderSection(
	section: LegalSection,
	config: LegalConfig
): LegalSection {
	return {
		...section,
		heading: renderLegalTemplate(section.heading, config),
		items: section.items?.map((item) => renderLegalTemplate(item, config)),
		paragraphs: section.paragraphs?.map((text) =>
			renderLegalTemplate(text, config)
		),
	};
}

/** Everything the `/legal/[doc]` page renders. */
export function legalPageView(
	id: LegalDocumentId,
	config: LegalConfig,
	production: boolean
): LegalPageView {
	const meta = LEGAL_DOCUMENTS[id];
	const template = LEGAL_TEMPLATES[id];
	return {
		banner: showLegalTemplateBanner({ config, production }),
		id,
		missing: missingLegalPlaceholders(config),
		processors: LEGAL_PROCESSORS,
		sections: template.sections.map((section) =>
			renderSection(section, config)
		),
		summary: renderLegalTemplate(template.summary, config),
		title: meta.title,
		version: meta.version,
	};
}

const SECTION_NUMBER = /^\d+\.\s*/u;
const NON_WORD = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;

/** Anchor id of a section heading: "4. Games and licenses" → "games-and-licenses". */
export function legalSectionId(heading: string): string {
	return heading
		.toLowerCase()
		.replace(SECTION_NUMBER, "")
		.replace(NON_WORD, "-")
		.replace(EDGE_DASHES, "");
}

/** The page as Markdown, for the "Copy Markdown" and "Open in" actions. */
export function legalMarkdown(view: LegalPageView): string {
	const lines = [
		`# ${view.title}`,
		"",
		view.summary,
		"",
		`Version ${view.version}`,
	];
	for (const section of view.sections) {
		lines.push("", `## ${section.heading}`);
		for (const text of section.paragraphs ?? []) {
			lines.push("", text);
		}
		if (section.items?.length) {
			lines.push("", ...section.items.map((item) => `- ${item}`));
		}
		if (section.processors) {
			lines.push(
				"",
				"| Processor | Purpose |",
				"| --- | --- |",
				...view.processors.map((p) => `| ${p.name} | ${p.purpose} |`)
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

/** "2026-10-24" or "2026-10-24.2" → "24 October 2026". */
export function legalDateLabel(version: string): string {
	const date = new Date(`${version.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(date.getTime())) {
		return version;
	}
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
		timeZone: "UTC",
		year: "numeric",
	});
}
