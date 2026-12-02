"use client";

import { Input } from "@alchemy/ui/components/input";
import { cn } from "@alchemy/ui/lib/utils";
import { Search, X } from "lucide-react";
import {
	createContext,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { Keys } from "@/components/keys";
import { paletteStore } from "@/lib/command-palette";
import { isImeComposing } from "@/lib/ime";
import { GO_KEY, GO_TIMEOUT_MS, isTypingTarget } from "@/lib/panel/sections";
import {
	activeSectionId,
	matchSections,
	neighbourSectionId,
	SETTINGS_SECTIONS,
	type SettingsSection as SectionInfo,
	sectionIdFromHash,
} from "@/lib/panel/settings-sections";
import { shortcutStore } from "@/lib/shortcuts";
import { useDirtySections } from "./settings-drafts";

/** A section counts as "in view" once its top is this close to the window top. */
const ACTIVE_LINE = 88;
const SECTION_SELECTOR = "[data-settings-section]";
/** Single keys stay with the control that has focus inside these. */
const KEY_OWNERS =
	'[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"]';

const SECTION_LABELS = new Map(
	SETTINGS_SECTIONS.map((section) => [section.id, section.label])
);

interface SettingsSearchValue {
	matched: ReadonlySet<string>;
	query: string;
}

const SettingsSearchContext = createContext<SettingsSearchValue | null>(null);

/** What the "Find a setting" box holds. Empty outside the Settings tab. */
export function useSettingsSearch(): string {
	return useContext(SettingsSearchContext)?.query ?? "";
}

export function SettingsSearchProvider({
	children,
	matched,
	query,
}: {
	children: ReactNode;
	matched: ReadonlySet<string>;
	query: string;
}) {
	const value = useMemo(() => ({ matched, query }), [matched, query]);
	return (
		<SettingsSearchContext.Provider value={value}>
			{children}
		</SettingsSearchContext.Provider>
	);
}

/**
 * One section of the Settings tab: the target of the index, of deep links
 * (`/settings#members`) and of the search. A section the search does not
 * match is hidden, not unmounted, so its unsaved edits stay.
 */
export function SettingsSection({
	id,
	children,
}: {
	id: string;
	children: ReactNode;
}) {
	const search = useContext(SettingsSearchContext);
	const hidden = search ? !search.matched.has(id) : false;
	return (
		<section
			aria-label={SECTION_LABELS.get(id)}
			className="grid scroll-mt-4 gap-2 outline-none empty:hidden"
			data-settings-section={id}
			hidden={hidden}
			id={id}
			tabIndex={-1}
		>
			{children}
		</section>
	);
}

function sectionElements(container: HTMLElement): HTMLElement[] {
	return [...container.querySelectorAll<HTMLElement>(SECTION_SELECTOR)];
}

/** Sections that render something for this user, in page order. */
function usePresentSections(
	containerRef: RefObject<HTMLElement | null>
): readonly SectionInfo[] {
	const [present, setPresent] = useState<readonly string[]>([]);
	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		const observer = new MutationObserver(() => scan());
		const scan = () => {
			const elements = sectionElements(container);
			for (const element of elements) {
				// A card that loads later (a feature flag, a query) joins the index.
				observer.observe(element, { childList: true });
			}
			const ids = elements
				.filter((element) => element.childElementCount > 0)
				.map((element) => element.dataset.settingsSection ?? "");
			setPresent((prev) => (prev.join() === ids.join() ? prev : ids));
		};
		observer.observe(container, { childList: true });
		scan();
		return () => observer.disconnect();
	}, [containerRef]);
	return useMemo(
		() => SETTINGS_SECTIONS.filter((section) => present.includes(section.id)),
		[present]
	);
}

/**
 * The section under the sticky header while the page scrolls. A section the
 * user jumped to stays the current one until they scroll away, even when it
 * is too close to the end of the page to reach the header.
 */
function useActiveSection(
	containerRef: RefObject<HTMLElement | null>,
	visibleIds: readonly string[]
): { active: string | null; pin: (id: string) => void } {
	const [active, setActive] = useState<string | null>(null);
	const pinned = useRef<{ id: string; y: number } | null>(null);
	const pin = useCallback((id: string) => {
		pinned.current = { id, y: window.scrollY };
		setActive(id);
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measure again when the shown sections change.
	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		let frame = 0;
		const measure = () => {
			frame = 0;
			const held = pinned.current;
			if (held && Math.abs(window.scrollY - held.y) < 2) {
				setActive(held.id);
				return;
			}
			pinned.current = null;
			const positions = sectionElements(container)
				.filter(
					(element) =>
						element.childElementCount > 0 && element.offsetParent !== null
				)
				.map((element) => ({
					id: element.dataset.settingsSection ?? "",
					top: element.getBoundingClientRect().top,
				}));
			const page = document.documentElement;
			const atEnd =
				window.scrollY > 0 &&
				window.innerHeight + window.scrollY >= page.scrollHeight - 2;
			setActive(activeSectionId(positions, ACTIVE_LINE, atEnd));
		};
		const schedule = () => {
			if (!frame) {
				frame = window.requestAnimationFrame(measure);
			}
		};
		schedule();
		window.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("resize", schedule);
		return () => {
			window.cancelAnimationFrame(frame);
			window.removeEventListener("scroll", schedule);
			window.removeEventListener("resize", schedule);
		};
	}, [containerRef, visibleIds]);
	return { active, pin };
}

/** Puts a section under the sticky header at once and moves focus to it. */
function scrollToSection(id: string): boolean {
	const element = document.getElementById(id);
	if (!element) {
		return false;
	}
	element.focus({ preventScroll: true });
	element.scrollIntoView({ behavior: "instant", block: "start" });
	return true;
}

export interface SettingsIndexState {
	active: string | null;
	containerRef: RefObject<HTMLDivElement | null>;
	findRef: RefObject<HTMLInputElement | null>;
	/** Scrolls to a section; clears a search that hides it. */
	jump: (id: string) => void;
	matched: ReadonlySet<string>;
	query: string;
	/** Sections on the page that the search keeps, in order. */
	results: readonly SectionInfo[];
	/** Every section on the page for this user. */
	sections: readonly SectionInfo[];
	setQuery: (query: string) => void;
}

/**
 * State of the section index: which sections exist for this user, the search,
 * the section in view, deep links, the keyboard shortcuts and the commands
 * this page adds to the Ctrl K palette.
 */
export function useSettingsIndex(
	terms: Readonly<Record<string, readonly string[]>>
): SettingsIndexState {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const findRef = useRef<HTMLInputElement | null>(null);
	const [query, setQuery] = useState("");
	const sections = usePresentSections(containerRef);
	const matched = useMemo(
		() => matchSections(query, sections, terms),
		[query, sections, terms]
	);
	const results = useMemo(
		() => sections.filter((section) => matched.has(section.id)),
		[matched, sections]
	);
	const visibleIds = useMemo(
		() => results.map((section) => section.id),
		[results]
	);
	const { active, pin } = useActiveSection(containerRef, visibleIds);

	const matchedRef = useRef(matched);
	const visibleRef = useRef(visibleIds);
	const activeRef = useRef(active);
	useEffect(() => {
		matchedRef.current = matched;
		visibleRef.current = visibleIds;
		activeRef.current = active;
	});

	const jump = useCallback(
		(id: string) => {
			const go = () => {
				if (scrollToSection(id)) {
					pin(id);
					activeRef.current = id;
					window.history.replaceState(window.history.state, "", `#${id}`);
				}
			};
			if (matchedRef.current.has(id)) {
				go();
				return;
			}
			// The search hides this section: show everything again, then go.
			setQuery("");
			window.setTimeout(go, 0);
		},
		[pin]
	);

	// Deep links: `/settings#members` lands on Members once it has rendered.
	const pendingHash = useRef<string | null>(null);
	useEffect(() => {
		pendingHash.current = sectionIdFromHash(window.location.hash);
		const onHash = () => {
			const id = sectionIdFromHash(window.location.hash);
			if (id) {
				jump(id);
			}
		};
		window.addEventListener("hashchange", onHash);
		return () => window.removeEventListener("hashchange", onHash);
	}, [jump]);
	useEffect(() => {
		const id = pendingHash.current;
		if (!(id && sections.some((section) => section.id === id))) {
			return;
		}
		// After this paint, so the cards above have their height.
		const timer = window.setTimeout(() => {
			pendingHash.current = null;
			if (scrollToSection(id)) {
				pin(id);
			}
		}, 0);
		return () => window.clearTimeout(timer);
	}, [pin, sections]);

	useEffect(() => {
		let armedAt = 0;
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one key map for the settings index, kept in one place to read it top to bottom
		const onKey = (event: KeyboardEvent) => {
			if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
				return;
			}
			const target = event.target as Element | null;
			if (isTypingTarget(target) || target?.closest?.(KEY_OWNERS)) {
				armedAt = 0;
				return;
			}
			const key = event.key.toLowerCase();
			// "G" then a letter goes to another part of the panel: not ours.
			if (armedAt && Date.now() - armedAt < GO_TIMEOUT_MS) {
				armedAt = 0;
				return;
			}
			armedAt = key === GO_KEY ? Date.now() : 0;
			if (key === "f") {
				event.preventDefault();
				findRef.current?.focus();
				findRef.current?.select();
				return;
			}
			if (key === "j" || key === "k") {
				const next = neighbourSectionId(
					visibleRef.current,
					activeRef.current,
					key === "j" ? 1 : -1
				);
				if (next) {
					event.preventDefault();
					jump(next);
				}
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [jump]);

	useEffect(
		() =>
			shortcutStore.register({
				heading: "Settings",
				id: "settings",
				items: [
					{ keys: ["F"], label: "Find a setting" },
					{ keys: ["J"], label: "Next section" },
					{ keys: ["K"], label: "Previous section" },
					{ keys: ["Ctrl", "S"], label: "Save all changes" },
				],
				order: 100,
			}),
		[]
	);

	useEffect(() => {
		if (sections.length === 0) {
			return;
		}
		return paletteStore.register({
			commands: sections.map((section) => ({
				id: `settings-${section.id}`,
				keywords: `settings ${section.keywords}`,
				label: `Settings: ${section.label}`,
				run: () => jump(section.id),
			})),
			heading: "Settings",
			id: "settings",
			order: 20,
		});
	}, [jump, sections]);

	return {
		active,
		containerRef,
		findRef,
		jump,
		matched,
		query,
		results,
		sections,
		setQuery,
	};
}

function IndexLink({
	section,
	current,
	dirty,
	onJump,
}: {
	section: SectionInfo;
	current: boolean;
	dirty: boolean;
	onJump: (id: string) => void;
}) {
	const onClick = useCallback(
		(event: React.MouseEvent<HTMLAnchorElement>) => {
			event.preventDefault();
			onJump(section.id);
		},
		[onJump, section.id]
	);
	return (
		<li className="shrink-0">
			<a
				aria-current={current ? "location" : undefined}
				className={cn(
					"flex h-7 items-center gap-2 whitespace-nowrap rounded-md px-2 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
					current && "bg-muted font-medium text-foreground",
					section.id === "danger" && !current && "hover:text-destructive"
				)}
				href={`#${section.id}`}
				onClick={onClick}
			>
				<span className="min-w-0 truncate">{section.label}</span>
				{dirty ? (
					<>
						<span
							aria-hidden
							className="size-1.5 shrink-0 rounded-full bg-warning lg:ml-auto"
						/>
						<span className="sr-only">, unsaved changes</span>
					</>
				) : null}
			</a>
		</li>
	);
}

/**
 * The index of the Settings tab: a "Find a setting" box and one link per
 * section. A column that stays in view on wide screens, a strip on a phone.
 */
export function SettingsIndex({ index }: { index: SettingsIndexState }) {
	const { active, findRef, jump, query, results, setQuery } = index;
	const dirty = useDirtySections();
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setQuery(event.target.value),
		[setQuery]
	);
	const clear = useCallback(() => {
		setQuery("");
		findRef.current?.focus();
	}, [findRef, setQuery]);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Escape") {
				event.preventDefault();
				if (query) {
					setQuery("");
				} else {
					event.currentTarget.blur();
				}
				return;
			}
			const [first] = results;
			if (event.key === "Enter" && first) {
				event.preventDefault();
				if (!isImeComposing(event)) {
					jump(first.id);
				}
			}
		},
		[jump, query, results, setQuery]
	);
	const searching = query.trim() !== "";
	return (
		<nav
			aria-label="Settings sections"
			className="min-w-0 lg:sticky lg:top-18 lg:max-h-[calc(100dvh-5.5rem)] lg:self-start lg:overflow-y-auto lg:p-0.5"
		>
			<div className="relative">
				<Search
					aria-hidden
					className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					aria-label="Find a setting"
					autoComplete="off"
					className="h-8 pr-8 pl-8 text-[13px]"
					onChange={onChange}
					onKeyDown={onKeyDown}
					placeholder="Find a setting"
					ref={findRef}
					spellCheck={false}
					value={query}
				/>
				{query ? (
					<button
						aria-label="Clear search"
						className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onClick={clear}
						type="button"
					>
						<X className="size-3.5" />
					</button>
				) : (
					<Keys
						className="pointer-events-none absolute top-1/2 right-1.5 hidden -translate-y-1/2 lg:inline-flex"
						keys={["F"]}
					/>
				)}
			</div>
			{results.length > 0 ? (
				<ul className="mt-2 flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:gap-px lg:overflow-visible lg:pb-0">
					{results.map((section) => (
						<IndexLink
							current={section.id === active}
							dirty={dirty.has(section.id)}
							key={section.id}
							onJump={jump}
							section={section}
						/>
					))}
				</ul>
			) : null}
			<p aria-live="polite" className="sr-only">
				{searching
					? `${results.length} ${results.length === 1 ? "section matches" : "sections match"}`
					: ""}
			</p>
		</nav>
	);
}

/** Shown in place of the cards when the search matches nothing. */
export function SettingsNoMatch({
	query,
	onClear,
}: {
	query: string;
	onClear: () => void;
}) {
	return (
		<div className="rounded-xl bg-card px-6 py-12 text-center">
			<p className="font-medium text-sm">No setting matches "{query.trim()}"</p>
			<p className="mt-1 text-[13px] text-muted-foreground">
				Try another word, like port, invite or sleep.
			</p>
			<button
				className="mt-3 rounded-sm text-[13px] underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
				onClick={onClear}
				type="button"
			>
				Clear search
			</button>
		</div>
	);
}
