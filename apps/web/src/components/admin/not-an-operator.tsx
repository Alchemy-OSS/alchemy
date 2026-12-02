import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";

/** What operator pages show everyone else (the pages are not discoverable). */
export function NotAnOperator() {
	return (
		<div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
			<Empty className="py-16">
				<EmptyHeader>
					<EmptyTitle>Page not found</EmptyTitle>
					<EmptyDescription>
						This page doesn't exist or you don't have access to it.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		</div>
	);
}
