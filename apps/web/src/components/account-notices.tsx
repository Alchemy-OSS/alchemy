"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { ScrollText, TriangleAlert } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
	CONSENT_BANNER_LEAD,
	consentBannerTitle,
	consentNotice,
	consentPromptKind,
	deletionBannerText,
	scheduledDeletion,
} from "@/lib/account-data";
import { authClient } from "@/lib/auth-client";
import { routes } from "@/lib/routes";
import { useAccount } from "@/lib/use-billing";
import { useSessionLikely } from "@/lib/use-session-likely";

/** Few people ever see it, so its code comes only when it opens. */
const ConsentDialog = dynamic(
	() => import("./consent-dialog").then((module) => module.ConsentDialog),
	{ ssr: false }
);

/**
 * Account-wide notices for signed-in users: the re-consent dialog when the
 * legal version changed or was never accepted (v5 B6), and a notice while
 * the account is scheduled for deletion (v5 H7). The notices are toasts in
 * the bottom right corner. The consent dialog can be dismissed for the
 * session (its toast stays) and never opens by itself on the legal, data
 * export/deletion or support pages, so the user can always stop or delete
 * servers and leave; the toast's "Review and accept" opens it on any page.
 * The API still gates create and pay on consent.
 */
export function AccountNotices() {
	const { data: session } = authClient.useSession();
	// Loads beside the session check when this browser was signed in last time.
	const account = useAccount(useSessionLikely());
	const pathname = usePathname();
	const [dismissed, setDismissed] = useState(false);
	const [reviewing, setReviewing] = useState(false);
	const dismiss = useCallback(() => {
		setDismissed(true);
		setReviewing(false);
	}, []);
	const review = useCallback(() => setReviewing(true), []);
	if (!(session && account.data)) {
		return null;
	}
	const deletion = scheduledDeletion(account.data);
	const notice = deletion
		? null
		: consentNotice({ account: account.data, dismissed, pathname, reviewing });
	return (
		<>
			{deletion ? <DeletionBanner text={deletionBannerText(deletion)} /> : null}
			{notice === "banner" ? (
				<ConsentBanner
					kind={consentPromptKind(account.data)}
					onReview={review}
				/>
			) : null}
			{notice === "dialog" ? (
				<ConsentDialog
					kind={consentPromptKind(account.data)}
					onDismiss={dismiss}
				/>
			) : null}
		</>
	);
}

// The dark theme's destructive red is a text ink, too light to carry white
// text as a fill: the danger notice deepens it there (--notice-ink).
const NOTICE_TONES = {
	danger: {
		body: "opacity-95",
		button: "bg-white text-(--notice-ink) hover:bg-white/90",
		chip: "bg-white/20 text-white",
		focus: "focus-visible:outline-white",
		shell:
			"bg-(--notice-ink) text-white [--notice-ink:var(--destructive)] dark:[--notice-ink:color-mix(in_oklch,var(--destructive),black_24%)]",
	},
	notice: {
		body: "opacity-80",
		button: "bg-background text-foreground hover:bg-background/85",
		chip: "bg-warning text-black",
		focus: "focus-visible:outline-background",
		shell: "bg-foreground text-background",
	},
} as const;

type NoticeTone = keyof typeof NOTICE_TONES;

const NOTICE_ACTION =
	"inline-flex h-9 items-center rounded-full font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid";

// While another toast sits in front and the stack is collapsed, the toaster
// shrinks this one to that toast's height: it is cut to a plain sliver then.
const NOTICE_TOAST =
	"group/notice data-[front=false]:data-[expanded=false]:overflow-hidden data-[front=false]:data-[expanded=false]:rounded-[1.75rem]";

// The notice's height, for the room the page leaves under its last row
// (see [data-account-notice] in index.css).
const NOTICE_HEIGHT_VAR = "--account-notice-height";
const BEHIND_CONTENT =
	"transition-opacity group-data-[front=false]/notice:group-data-[expanded=false]/notice:opacity-0";

/**
 * Shows a notice as a toast for as long as the caller is mounted: bottom
 * right from md up, bottom centre above the icon bar on phones, wherever the
 * app's other toasts go and stacked with them. It stays until the caller
 * goes: it has no timer and can't be swiped away. Returns the effect's
 * clean-up.
 */
function showNotice(id: string, notice: React.ReactElement): () => void {
	toast.custom(() => notice, {
		className: NOTICE_TOAST,
		dismissible: false,
		duration: Number.POSITIVE_INFINITY,
		id,
	});
	return () => {
		toast.dismiss(id);
	};
}

/**
 * The look of an account notice: a fully rounded card in the page's ink, a
 * round icon chip, a title with one line under it, and pill actions.
 */
function FloatingNotice({
	actions,
	children,
	icon,
	title,
	tone,
}: {
	actions: React.ReactNode;
	children: React.ReactNode;
	icon: React.ReactNode;
	title: string;
	tone: NoticeTone;
}) {
	const look = NOTICE_TONES[tone];
	const shell = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = shell.current;
		if (!element) {
			return;
		}
		const root = document.documentElement;
		let tallest = 0;
		// Behind another toast it is cut down to a sliver: keep its full height.
		const publish = () => {
			tallest = Math.max(tallest, element.offsetHeight);
			root.style.setProperty(NOTICE_HEIGHT_VAR, `${tallest}px`);
		};
		publish();
		const observer = new ResizeObserver(publish);
		observer.observe(element);
		return () => {
			observer.disconnect();
			root.style.removeProperty(NOTICE_HEIGHT_VAR);
		};
	}, []);
	return (
		<div
			className={cn(
				"flex w-full flex-col gap-2 rounded-[1.75rem] p-2 font-sans text-[13px] leading-snug shadow-black/20 shadow-xl print:hidden",
				look.shell
			)}
			data-account-notice=""
			ref={shell}
		>
			<div
				className={cn(
					"flex min-w-0 items-start gap-2.5 px-1.5 pt-1.5",
					BEHIND_CONTENT
				)}
			>
				<span
					className={cn(
						"grid size-6 shrink-0 place-items-center rounded-full [&_svg]:size-3.5",
						look.chip
					)}
				>
					{icon}
				</span>
				<p className="min-w-0 pt-0.5">
					<span className="block font-medium">{title}</span>
					<span className={look.body}>{children}</span>
				</p>
			</div>
			<div
				className={cn(
					"flex shrink-0 items-center justify-end gap-1",
					BEHIND_CONTENT
				)}
			>
				{actions}
			</div>
		</div>
	);
}

function ConsentBanner({
	kind,
	onReview,
}: {
	kind: "updated" | "first";
	onReview: () => void;
}) {
	useEffect(() => {
		const look = NOTICE_TONES.notice;
		return showNotice(
			"account-consent",
			<FloatingNotice
				actions={
					<>
						<Link
							className={cn(
								NOTICE_ACTION,
								look.focus,
								"px-3 opacity-80 hover:bg-background/10 hover:opacity-100"
							)}
							href={routes.legal("terms")}
						>
							Read the terms
						</Link>
						<button
							className={cn(NOTICE_ACTION, look.focus, look.button, "px-3.5")}
							onClick={onReview}
							type="button"
						>
							Review and accept
						</button>
					</>
				}
				icon={<ScrollText aria-hidden />}
				title={consentBannerTitle(kind)}
				tone="notice"
			>
				{CONSENT_BANNER_LEAD}
			</FloatingNotice>
		);
	}, [kind, onReview]);
	return null;
}

function DeletionBanner({ text }: { text: string }) {
	useEffect(() => {
		const look = NOTICE_TONES.danger;
		return showNotice(
			"account-deletion",
			<FloatingNotice
				actions={
					<Link
						className={cn(NOTICE_ACTION, look.focus, look.button, "px-3.5")}
						href={routes.accountData}
					>
						Cancel deletion
					</Link>
				}
				icon={<TriangleAlert aria-hidden />}
				title="Account deletion scheduled"
				tone="danger"
			>
				{text}
			</FloatingNotice>
		);
	}, [text]);
	return null;
}
