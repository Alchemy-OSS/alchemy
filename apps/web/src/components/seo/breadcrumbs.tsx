import type { Route } from "next";
import Link from "next/link";

import type { Crumb } from "@/lib/seo/json-ld";

/**
 * Visible breadcrumb trail. The BreadcrumbList JSON-LD of the page is built
 * from the same crumbs, so the two always match.
 */
export function Breadcrumbs({
	className,
	crumbs,
}: {
	className?: string;
	crumbs: readonly Crumb[];
}) {
	return (
		<nav aria-label="Breadcrumb" className={className}>
			<ol className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
				{crumbs.map((crumb, index) => {
					const last = index === crumbs.length - 1;
					return (
						<li className="flex items-center gap-1.5" key={crumb.path}>
							{last ? (
								<span aria-current="page" className="text-foreground">
									{crumb.label}
								</span>
							) : (
								<>
									<Link
										className="underline-offset-4 transition-colors hover:text-foreground hover:underline"
										href={crumb.path as Route}
									>
										{crumb.label}
									</Link>
									<span aria-hidden="true">/</span>
								</>
							)}
						</li>
					);
				})}
			</ol>
		</nav>
	);
}
