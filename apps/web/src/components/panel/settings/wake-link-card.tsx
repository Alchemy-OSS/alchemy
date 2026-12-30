"use client";

import type { WakeLinkDto } from "@alchemy/shared/wake-link";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Loader2 } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import { CopyButton } from "@/components/copy-button";
import { SkeletonOf } from "@/components/skullet";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { wakeLinkApi, wakeLinkKey } from "@/lib/wake-link";

import { usePanel } from "../panel-context";
import { SAMPLE_WAKE_LINK } from "./skeleton-samples";

function WakeLinkForm({ link }: { link: WakeLinkDto }) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const onSaved = useCallback(
		(next: WakeLinkDto) =>
			queryClient.setQueryData(wakeLinkKey(server.id), next),
		[queryClient, server.id]
	);
	const create = useMutation({
		mutationFn: () => wakeLinkApi.create(server.id),
		onError: (error) =>
			toast.error(`Could not create the link: ${errorMessage(error)}`),
		onSuccess: onSaved,
	});
	const remove = useMutation({
		mutationFn: () => wakeLinkApi.remove(server.id),
		onError: (error) =>
			toast.error(`Could not turn off the link: ${errorMessage(error)}`),
		onSuccess: onSaved,
	});
	const onCreate = useCallback(() => create.mutate(), [create]);
	const onRemove = useCallback(() => remove.mutate(), [remove]);
	const busy = create.isPending || remove.isPending;
	return (
		<>
			{link.url ? (
				<CardContent className="grid gap-1.5 py-4">
					<div className="flex min-w-0 items-center gap-2">
						<code className="min-w-0 break-all text-xs">{link.url}</code>
						<CopyButton label="Copy wake link" value={link.url} />
					</div>
					<p className="text-muted-foreground text-xs">
						Anyone with this link can wake the server, and a running server
						costs what it always costs. A new link replaces this one.
					</p>
				</CardContent>
			) : null}
			<CardFooter className="flex flex-wrap justify-end gap-2">
				{link.url ? (
					<Button disabled={busy} onClick={onRemove} variant="outline">
						{remove.isPending ? <Loader2 className="animate-spin" /> : null}
						Turn off link
					</Button>
				) : null}
				<Button disabled={busy} onClick={onCreate} variant="outline">
					{create.isPending ? <Loader2 className="animate-spin" /> : <Link2 />}
					{link.url ? "New link" : "Create link"}
				</Button>
			</CardFooter>
		</>
	);
}

/** The private wake link (#49): friends wake the server without an account. */
export function WakeLinkCard() {
	const { server } = usePanel();
	const query = useQuery({
		queryFn: () => wakeLinkApi.get(server.id),
		queryKey: wakeLinkKey(server.id),
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status < 500) && count < 2,
	});
	if (query.isError && !query.data) {
		return null;
	}
	return (
		<SkeletonOf
			data={query.data}
			id="panel-wake-link"
			label="Loading wake link"
			sample={SAMPLE_WAKE_LINK}
		>
			{(link) => (
				<Card>
					<CardHeader>
						<CardTitle>Wake link</CardTitle>
						<CardDescription>
							A private page where your friends see if the server sleeps and
							wake it with one button. They need no account.
						</CardDescription>
					</CardHeader>
					<WakeLinkForm link={link} />
				</Card>
			)}
		</SkeletonOf>
	);
}
