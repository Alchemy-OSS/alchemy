"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { Route } from "next";
import Link from "next/link";
import { type ComponentProps, useCallback, useEffect, useMemo } from "react";

import { pushAddress } from "@/lib/panel/address";
import { isPlainLeftClick } from "@/lib/panel/navigation-guard";
import { filesHref } from "@/lib/panel/paths";
import { createHoverIntent, prefetchFilesDir } from "@/lib/panel/prefetch";

import { usePanel } from "../panel-context";

/**
 * How long the pointer must rest on a folder before its listing loads.
 * Longer than for tabs: a pointer travelling down a long list crosses many
 * rows, and each listing is a request to the game server.
 */
const FOLDER_HOVER_INTENT_MS = 120;

/**
 * Open a folder in place: its listing is asked for at once and only the
 * address changes, so nothing waits on the web server.
 */
export function useOpenDir(base: string): (path: string) => void {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	return useCallback(
		(path: string) => {
			prefetchFilesDir(queryClient, server.id, path);
			pushAddress(filesHref(base, { path }));
		},
		[base, queryClient, server.id]
	);
}

/**
 * Loads a folder's listing when its row or link is focused or touched, or
 * when the pointer rests on it, so the folder opens already filled in.
 * Spread the result on the element. `null` (a file) does nothing.
 */
export function useDirWarmup(path: string | null) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const intent = useMemo(
		() =>
			createHoverIntent(
				(dir: string) => prefetchFilesDir(queryClient, server.id, dir),
				FOLDER_HOVER_INTENT_MS
			),
		[queryClient, server.id]
	);
	useEffect(() => intent.cancel, [intent]);
	return useMemo(
		() =>
			path === null
				? {}
				: {
						onFocus: () => intent.now(path),
						onPointerEnter: () => intent.enter(path),
						onPointerLeave: intent.cancel,
						onTouchStart: () => intent.now(path),
					},
		[intent, path]
	);
}

/** A link to a folder that opens it in place (see {@link useOpenDir}). */
export function DirLink({
	base,
	onClick,
	path,
	...props
}: Omit<ComponentProps<typeof Link>, "href"> & { base: string; path: string }) {
	const open = useOpenDir(base);
	const warm = useDirWarmup(path);
	const handleClick = useCallback(
		(event: React.MouseEvent<HTMLAnchorElement>) => {
			onClick?.(event);
			if (event.defaultPrevented || !isPlainLeftClick(event)) {
				return;
			}
			event.preventDefault();
			open(path);
		},
		[onClick, open, path]
	);
	return (
		<Link
			{...props}
			{...warm}
			href={filesHref(base, { path }) as Route}
			onClick={handleClick}
			prefetch={false}
		/>
	);
}
