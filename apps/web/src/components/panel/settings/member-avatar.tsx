import type { MemberDto } from "@alchemy/shared/permissions";

function initialOf(name: string, email: string): string {
	return (name.trim()[0] ?? email[0] ?? "?").toUpperCase();
}

/** A member's picture, or the first letter of their name in a circle. */
export function MemberAvatar({
	member,
}: {
	member: Pick<MemberDto, "email" | "image" | "name">;
}) {
	if (member.image) {
		return (
			// biome-ignore lint/performance/noImgElement: user avatars come from arbitrary OAuth hosts not configured for next/image.
			<img
				alt=""
				className="size-8 shrink-0 rounded-full border object-cover"
				height={32}
				src={member.image}
				width={32}
			/>
		);
	}
	return (
		<span
			aria-hidden
			className="flex size-8 shrink-0 items-center justify-center rounded-full border font-medium text-xs"
		>
			{initialOf(member.name, member.email)}
		</span>
	);
}
