"use client";

import { SlideFrame } from "@alchemy/ui/components/tab-slide";
import { type TabSlide, useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { onPhone } from "@alchemy/ui/lib/touch";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { createContext, use, useCallback, useState } from "react";

const TabsSlide = createContext<TabSlide<string> | null>(null);

function useTabsSlide(): TabSlide<string> {
	const slide = use(TabsSlide);
	if (!slide) {
		throw new Error("This part of the tabs must be inside <Tabs>");
	}
	return slide;
}

/**
 * Tabs with their content. On a phone the content and the active tab's mark
 * slide with the finger (lib/tab-slide.ts); from md up a tab opens at once.
 */
function Tabs({
	className,
	defaultValue = "",
	onLand,
	onValueChange,
	orientation = "horizontal",
	value,
	...props
}: Omit<
	TabsPrimitive.Root.Props,
	"defaultValue" | "onValueChange" | "value"
> & {
	defaultValue?: string;
	/** A finger landed: load what the tabs next to the open one need. */
	onLand?: (neighbours: string[]) => void;
	onValueChange?: (value: string) => void;
	value?: string;
}) {
	const [own, setOwn] = useState(defaultValue);
	const tab = value ?? own;
	const slide = useTabSlide({
		onLand,
		onTab: (next: string) => {
			setOwn(next);
			onValueChange?.(next);
		},
		phone: () => orientation === "horizontal" && onPhone(),
		tab,
	});
	const { to } = slide;
	const onChange = useCallback((next: unknown) => to(String(next)), [to]);
	return (
		<TabsSlide value={slide}>
			<TabsPrimitive.Root
				className={cn(
					"group/tabs flex gap-2 data-horizontal:flex-col",
					className
				)}
				data-orientation={orientation}
				data-slot="tabs"
				onValueChange={onChange}
				orientation={orientation}
				value={tab}
				{...props}
			/>
		</TabsSlide>
	);
}

const tabsListVariants = cva(
	"group/tabs-list relative inline-flex w-fit items-center justify-center rounded-md p-[3px] text-muted-foreground group-data-horizontal/tabs:h-9 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
	{
		defaultVariants: {
			variant: "default",
		},
		variants: {
			variant: {
				default: "bg-muted",
				line: "gap-4 rounded-none bg-transparent p-0 group-data-horizontal/tabs:border-b",
			},
		},
	}
);

/**
 * The mark under the active tab: a raised pill (default) or an underline
 * (line). It slides and resizes to the tab you pick instead of jumping there,
 * on the kit's smooth curve (tokens.css). On a phone it is the slide's mark,
 * which moves with the content.
 */
const TAB_INDICATOR = cn(
	"absolute top-(--active-tab-top) left-(--active-tab-left) z-0 h-(--active-tab-height) w-(--active-tab-width) rounded-sm bg-background shadow-xs transition-[left,top,width,height] duration-250 ease-smooth in-data-sliding:transition-none dark:bg-foreground/15",
	"group-data-[variant=line]/tabs-list:top-auto group-data-[variant=line]/tabs-list:-bottom-px group-data-[variant=line]/tabs-list:h-0.5 group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:bg-foreground group-data-[variant=line]/tabs-list:shadow-none",
	"group-data-vertical/tabs:group-data-[variant=line]/tabs-list:top-(--active-tab-top) group-data-vertical/tabs:group-data-[variant=line]/tabs-list:-right-1 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:left-auto group-data-vertical/tabs:group-data-[variant=line]/tabs-list:h-(--active-tab-height) group-data-vertical/tabs:group-data-[variant=line]/tabs-list:w-0.5"
);

function TabsList({
	children,
	className,
	variant = "default",
	...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
	const { mark } = useTabsSlide();
	return (
		<TabsPrimitive.List
			className={cn(tabsListVariants({ variant }), className)}
			data-slot="tabs-list"
			data-variant={variant}
			{...props}
		>
			{children}
			<TabsPrimitive.Indicator
				className={TAB_INDICATOR}
				data-slot="tabs-indicator"
				ref={mark}
				renderBeforeHydration
			/>
		</TabsPrimitive.List>
	);
}

function TabsTrigger({
	className,
	value,
	...props
}: TabsPrimitive.Tab.Props) {
	return (
		<TabsPrimitive.Tab
			className={cn(
				"relative z-10 inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-transparent px-2.5 py-0.5 font-medium text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-1 focus-visible:outline-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:py-[calc(--spacing(1.25))] [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
				"group-data-[variant=line]/tabs-list:flex-none group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:px-0 group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
				"data-active:text-foreground",
				className
			)}
			data-slot="tabs-trigger"
			data-tab={String(value)}
			value={value}
			{...props}
		/>
	);
}

/** Around the `TabsContent` parts, and nothing else: what slides on a phone. */
function TabsPanels({
	className,
	...props
}: Omit<React.ComponentProps<typeof SlideFrame>, "ref">) {
	const { frame } = useTabsSlide();
	return (
		<SlideFrame className={cn("flex-1", className)} ref={frame} {...props} />
	);
}

/** For the closed pane that is on the page next to the open one. */
const BESIDE = { hidden: false, keepMounted: true };

function TabsContent({ className, value, ...props }: TabsPrimitive.Panel.Props) {
	const { beside } = useTabsSlide();
	return (
		<TabsPrimitive.Panel
			className={cn("flex-1 text-sm outline-none", className)}
			data-pane={String(value)}
			data-slot="tabs-content"
			value={value}
			{...(beside === value ? BESIDE : null)}
			{...props}
		/>
	);
}

export {
	Tabs,
	TabsContent,
	TabsList,
	TabsPanels,
	TabsTrigger,
	tabsListVariants,
};
