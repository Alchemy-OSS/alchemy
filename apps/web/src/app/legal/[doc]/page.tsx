import {
	LEGAL_DOCUMENT_LIST,
	LEGAL_TEMPLATE_BANNER,
} from "@alchemy/shared/legal";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LegalActions } from "@/components/legal/legal-actions";
import { LegalContents } from "@/components/legal/legal-contents";
import { SiteFooter } from "@/components/site-footer";
import {
	type LegalPageView,
	legalConfig,
	legalDateLabel,
	legalMarkdown,
	legalPageView,
	legalSectionId,
	parseLegalDocumentId,
} from "@/lib/legal";
import { routes } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo/metadata";
import { legalSeo } from "@/lib/seo/pages";

export const dynamicParams = false;

export function generateStaticParams() {
	return LEGAL_DOCUMENT_LIST.map((doc) => ({ doc: doc.id }));
}

function viewFor(doc: string): LegalPageView | null {
	const id = parseLegalDocumentId(doc);
	if (!id) {
		return null;
	}
	return legalPageView(
		id,
		legalConfig(),
		process.env.NODE_ENV === "production"
	);
}

export async function generateMetadata({
	params,
}: {
	params: Promise<{ doc: string }>;
}): Promise<Metadata> {
	const view = viewFor((await params).doc);
	if (!view) {
		return {};
	}
	return pageMetadata(
		legalSeo({
			path: routes.legal(view.id),
			summary: view.summary,
			title: view.title,
		})
	);
}

/** Reading type, shared with Ryu's legal pages: full-size body, roomy leading. */
const BODY = "text-[15px] text-foreground/90 leading-7 sm:text-base";

function TemplateBanner({ missing }: { missing: string[] }) {
	return (
		<div
			className="mb-10 flex items-start gap-3 rounded-lg bg-muted/60 px-4 py-3 text-sm"
			role="note"
		>
			<span
				aria-hidden
				className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning"
			/>
			<div className="grid gap-1">
				<p>{LEGAL_TEMPLATE_BANNER}</p>
				{missing.length > 0 ? (
					<p className="text-[13px] text-muted-foreground">
						Not configured yet: {missing.map((key) => `{{${key}}}`).join(", ")}.
					</p>
				) : null}
			</div>
		</div>
	);
}

function Processors({
	processors,
}: {
	processors: LegalPageView["processors"];
}) {
	return (
		<div className="my-5 overflow-x-auto rounded-xl bg-card">
			<table className="w-full text-left text-sm">
				<caption className="sr-only">Data processors</caption>
				<thead className="text-muted-foreground">
					<tr>
						<th className="px-4 py-2.5 font-medium" scope="col">
							Processor
						</th>
						<th className="px-4 py-2.5 font-medium" scope="col">
							Purpose
						</th>
					</tr>
				</thead>
				<tbody className="divide-y divide-background">
					{processors.map((processor) => (
						<tr key={processor.name}>
							<td className="px-4 py-2.5 align-top font-medium">
								{processor.name}
							</td>
							<td className="px-4 py-2.5 text-foreground/80">
								{processor.purpose}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function OtherPolicies({ current }: { current: LegalPageView["id"] }) {
	const others = LEGAL_DOCUMENT_LIST.filter((doc) => doc.id !== current);
	return (
		<nav aria-label="Other policies" className="mt-16 pt-8">
			<h2 className="font-medium text-muted-foreground text-sm">
				Other policies
			</h2>
			<ul className="mt-3 flex flex-wrap gap-2">
				{others.map((doc) => (
					<li key={doc.id}>
						<Link
							className="inline-flex h-8 items-center rounded-full bg-secondary px-3.5 text-[13px] transition-colors hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							href={routes.legal(doc.id)}
						>
							{doc.title}
						</Link>
					</li>
				))}
			</ul>
		</nav>
	);
}

export default async function LegalPage({
	params,
}: {
	params: Promise<{ doc: string }>;
}) {
	const view = viewFor((await params).doc);
	if (!view) {
		notFound();
	}
	const headings = view.sections.map((section) => ({
		id: legalSectionId(section.heading),
		text: section.heading,
	}));

	return (
		<>
			<div className="mx-auto w-full max-w-2xl px-4 pt-14 pb-24 md:px-6 md:pt-24 xl:grid xl:max-w-[64rem] xl:grid-cols-[minmax(0,42rem)_16rem] xl:gap-16">
				<article className="min-w-0">
					<header className="mb-10">
						<h1 className="text-pretty font-[450] text-[38px] leading-[1.04] tracking-[-0.055em] sm:text-[52px]">
							{view.title}
						</h1>
						<p className="mt-3 text-muted-foreground text-sm">
							Updated{" "}
							<time dateTime={view.version.slice(0, 10)}>
								{legalDateLabel(view.version)}
							</time>
						</p>
						<div className="mt-6">
							<LegalActions markdown={legalMarkdown(view)} />
						</div>
						<details className="motion-details group/contents mt-6 text-sm xl:hidden">
							<summary className="cursor-pointer list-none font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
								<span className="inline-block transition-transform group-open/contents:rotate-90">
									›
								</span>{" "}
								Contents
							</summary>
							<LegalContents className="mt-3" headings={headings} />
						</details>
					</header>

					{view.banner ? <TemplateBanner missing={view.missing} /> : null}

					<p className={`${BODY} mb-2`}>
						<strong className="font-medium text-foreground">In short:</strong>{" "}
						{view.summary}
					</p>

					{view.sections.map((section) => (
						<section
							aria-labelledby={legalSectionId(section.heading)}
							key={section.heading}
						>
							<h2
								className="mt-10 mb-3 scroll-mt-24 font-[450] text-xl tracking-[-0.03em] md:text-2xl"
								id={legalSectionId(section.heading)}
							>
								{section.heading}
							</h2>
							{section.paragraphs?.map((text) => (
								<p className={`${BODY} mb-5`} key={text}>
									{text}
								</p>
							))}
							{section.items ? (
								<ul className={`${BODY} my-4 ms-1 list-disc space-y-2 ps-5`}>
									{section.items.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							) : null}
							{section.processors ? (
								<Processors processors={view.processors} />
							) : null}
						</section>
					))}

					<OtherPolicies current={view.id} />
				</article>

				<aside aria-label="Contents" className="hidden xl:block">
					<div className="sticky top-24">
						<LegalContents headings={headings} />
					</div>
				</aside>
			</div>
			<SiteFooter />
		</>
	);
}
