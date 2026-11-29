"use client";

import { Skeleton } from "@alchemy/ui/components/skeleton";
import type { BeforeMount, OnMount } from "@monaco-editor/react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useRef } from "react";

import { languageForPath } from "@/lib/panel/paths";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
	loading: () => <Skeleton className="h-full w-full rounded-none" />,
	ssr: false,
});

/** Same themes as the file editor (files/file-editor.tsx), defined again so this view loads on its own. */
const defineThemes: BeforeMount = (monaco) => {
	monaco.editor.defineTheme("alchemy-dark", {
		base: "vs-dark",
		colors: {
			"editor.background": "#000000",
			"editor.lineHighlightBackground": "#0a0a0a",
			"editor.lineHighlightBorder": "#00000000",
			"editor.selectionBackground": "#ffffff33",
			"editorCursor.foreground": "#ffffff",
			"editorGutter.background": "#000000",
			"editorLineNumber.activeForeground": "#e5e5e5",
			"editorLineNumber.foreground": "#525252",
			"editorWidget.background": "#0a0a0a",
			"editorWidget.border": "#262626",
			"scrollbarSlider.background": "#ffffff14",
			"scrollbarSlider.hoverBackground": "#ffffff24",
		},
		inherit: true,
		rules: [],
	});
	monaco.editor.defineTheme("alchemy-light", {
		base: "vs",
		colors: {
			"editor.background": "#ffffff",
			"editor.lineHighlightBackground": "#fafafa",
			"editor.lineHighlightBorder": "#00000000",
		},
		inherit: true,
		rules: [],
	});
};

/**
 * Text view of a config file. Uncontrolled like the file editor: it starts
 * from `initial` and reports every change; remount it (with `key`) to load
 * new text.
 */
export function RawConfigEditor({
	serverId,
	path,
	initial,
	readOnly,
	onChange,
	onSave,
}: {
	serverId: string;
	path: string;
	initial: string;
	readOnly: boolean;
	onChange: (value: string) => void;
	onSave: () => void;
}) {
	const { resolvedTheme } = useTheme();
	const saveRef = useRef(onSave);
	useEffect(() => {
		saveRef.current = onSave;
	}, [onSave]);

	const onMount = useCallback<OnMount>((editor, monaco) => {
		// KeyMod flags and KeyCodes occupy disjoint bits, so + is equivalent to |.
		editor.addCommand(monaco.KeyMod.CtrlCmd + monaco.KeyCode.KeyS, () => {
			saveRef.current();
		});
		editor.focus();
	}, []);
	const handleChange = useCallback(
		(value: string | undefined) => onChange(value ?? ""),
		[onChange]
	);

	return (
		<div className="h-[65vh] min-h-80">
			<MonacoEditor
				beforeMount={defineThemes}
				defaultValue={initial}
				language={languageForPath(path)}
				onChange={handleChange}
				onMount={onMount}
				options={{
					fontSize: 13,
					minimap: { enabled: false },
					readOnly,
					scrollBeyondLastLine: false,
					tabSize: 2,
				}}
				path={`${serverId}/${path}#config-form`}
				theme={resolvedTheme === "light" ? "alchemy-light" : "alchemy-dark"}
			/>
		</div>
	);
}
