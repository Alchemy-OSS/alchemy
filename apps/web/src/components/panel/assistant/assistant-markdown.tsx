"use client";

import { defaultRehypePlugins, Streamdown } from "streamdown";

/**
 * Streamdown's default rehype pipeline, but with `rehype-harden` blocking every
 * image source (remote and data:), so model output can't exfiltrate data via
 * auto-loaded image URLs. Links keep their default (safe-link) behavior.
 */
const rehypePlugins = Object.entries(defaultRehypePlugins).map(
	([name, plugin]) => {
		if (name === "harden" && Array.isArray(plugin)) {
			const [harden, options] = plugin;
			return [
				harden,
				{
					...(options && typeof options === "object" ? options : {}),
					allowDataImages: false,
					allowedImagePrefixes: [],
				},
			] as typeof plugin;
		}
		return plugin;
	}
);

/**
 * One assistant answer as Markdown. Its own module so the assistant tab loads
 * the Markdown renderer after its first paint instead of before it.
 */
export default function AssistantMarkdown({
	streaming,
	text,
}: {
	streaming: boolean;
	text: string;
}) {
	return (
		<Streamdown isAnimating={streaming} rehypePlugins={rehypePlugins}>
			{text}
		</Streamdown>
	);
}
