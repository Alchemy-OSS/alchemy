import { SkeletonBox } from "skullet/react";

/**
 * A page whose code or session is still on its way. There is no content yet
 * to trace, so Skullet draws a heading bar and a block where the page lands.
 */
export default function Loader({ label = "Loading" }: { label?: string }) {
	return (
		<div
			className="mx-auto grid w-full max-w-5xl gap-4 px-4 pt-16"
			role="status"
		>
			<SkeletonBox height="1.75rem" width="12rem" />
			<SkeletonBox height="16rem" width="100%" />
			<span className="sr-only">{label}</span>
		</div>
	);
}
