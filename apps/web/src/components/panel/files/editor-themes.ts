import type { BeforeMount } from "@monaco-editor/react";

/** Pure-black dark theme (vs-dark base) and a clean white light theme. */
export const defineEditorThemes: BeforeMount = (monaco) => {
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
