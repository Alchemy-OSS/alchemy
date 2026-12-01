"use client";

import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useCallback } from "react";

const THEMES = [
	{ icon: Sun, label: "Light", value: "light" },
	{ icon: Moon, label: "Dark", value: "dark" },
	{ icon: Monitor, label: "System", value: "system" },
] as const;

function ThemeOption({
	checked,
	icon: Icon,
	label,
	onSelect,
	value,
}: {
	checked: boolean;
	icon: LucideIcon;
	label: string;
	onSelect: (value: string) => void;
	value: string;
}) {
	const onChange = useCallback(() => onSelect(value), [onSelect, value]);
	return (
		<label className="relative flex-1">
			<input
				checked={checked}
				className="peer sr-only"
				name="mobile-bar-theme"
				onChange={onChange}
				type="radio"
				value={value}
			/>
			<span className="flex h-10 items-center justify-center gap-1.5 rounded-full text-[13px] text-muted-foreground transition-colors peer-checked:bg-background peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
				<Icon aria-hidden className="size-4" />
				{label}
			</span>
		</label>
	);
}

/** Light, dark or the phone's own setting; the header's theme switch. */
export function ThemeSwitch() {
	const { setTheme, theme } = useTheme();
	return (
		<fieldset className="flex items-center gap-3 px-2 py-1">
			<legend className="sr-only">Theme</legend>
			<div className="flex flex-1 rounded-full bg-muted p-1">
				{THEMES.map((option) => (
					<ThemeOption
						checked={(theme ?? "system") === option.value}
						icon={option.icon}
						key={option.value}
						label={option.label}
						onSelect={setTheme}
						value={option.value}
					/>
				))}
			</div>
		</fieldset>
	);
}
