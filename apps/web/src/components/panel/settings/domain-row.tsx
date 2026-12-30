"use client";

import type { CustomDomainDto, DomainsResponse } from "@alchemy/shared/domains";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import { Ago } from "@/components/ago-time";
import { CopyButton } from "@/components/copy-button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { DOMAIN_STATUS_LABELS } from "@/lib/panel/network";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "../panel-context";

const STATUS_VARIANT: Record<
	CustomDomainDto["status"],
	"default" | "secondary" | "outline" | "destructive"
> = {
	failed: "destructive",
	misconfigured: "secondary",
	pending: "outline",
	verified: "default",
};

/** One custom domain of the Address card: its status, DNS records and actions. */
export function DomainRow({
	domain,
	onRemove,
}: {
	domain: CustomDomainDto;
	onRemove: (domain: CustomDomainDto) => void;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const key = panelKeys.domains(server.id);
	const verify = useMutation({
		mutationFn: () => api.domains.verify(server.id, domain.host),
		onError: (error) => toast.error(`Check failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData<DomainsResponse>(key, (prev) =>
				prev
					? {
							...prev,
							domains: prev.domains.map((d) =>
								d.host === next.host ? next : d
							),
						}
					: prev
			);
			if (next.status === "verified") {
				toast.success(`${next.host} is verified`);
				queryClient.invalidateQueries({
					exact: true,
					queryKey: queryKeys.server(server.id),
				});
			} else {
				toast.message(next.lastError ?? DOMAIN_STATUS_LABELS[next.status]);
			}
		},
	});
	const onVerify = useCallback(() => verify.mutate(), [verify]);
	const remove = useCallback(() => onRemove(domain), [domain, onRemove]);
	return (
		<li className="grid gap-3 rounded-lg bg-background p-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2">
					<code className="truncate font-sans text-sm">{domain.host}</code>
					<Badge variant={STATUS_VARIANT[domain.status]}>
						{DOMAIN_STATUS_LABELS[domain.status]}
					</Badge>
				</div>
				<div className="flex gap-1">
					{domain.status === "verified" ? null : (
						<Button
							disabled={verify.isPending}
							onClick={onVerify}
							size="xs"
							variant="outline"
						>
							{verify.isPending ? (
								<Loader2 className="animate-spin" />
							) : (
								<RefreshCw />
							)}
							Verify now
						</Button>
					)}
					<Button
						aria-label={`Remove ${domain.host}`}
						onClick={remove}
						size="icon-xs"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</div>
			{domain.status === "verified" ? null : (
				<div className="grid gap-1.5">
					<p className="text-muted-foreground text-xs">
						{domain.status === "misconfigured"
							? "The TXT record is right, but the domain doesn't point at the server yet. Point the CNAME at the value below (the server's platform address, not its subdomain):"
							: "Create these records at your DNS provider:"}
					</p>
					<div className="overflow-x-auto rounded-md bg-card">
						<table className="w-full text-left text-xs">
							<thead className="text-muted-foreground">
								<tr>
									<th className="px-2 py-1.5 font-normal" scope="col">
										Type
									</th>
									<th className="px-2 py-1.5 font-normal" scope="col">
										Name
									</th>
									<th className="px-2 py-1.5 font-normal" scope="col">
										Value
									</th>
								</tr>
							</thead>
							<tbody>
								{domain.records.map((record) => (
									<tr key={`${record.type}-${record.name}`}>
										<td className="px-2 py-1.5">{record.type}</td>
										<td className="px-2 py-1.5">
											<span className="inline-flex items-center gap-1">
												<span className="break-all">{record.name}</span>
												<CopyButton label="Copy name" value={record.name} />
											</span>
										</td>
										<td className="px-2 py-1.5">
											<span className="inline-flex items-center gap-1">
												<span className="break-all">{record.value}</span>
												<CopyButton label="Copy value" value={record.value} />
											</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			)}
			<p
				className={cn(
					"text-xs",
					domain.lastError ? "text-destructive" : "text-muted-foreground"
				)}
			>
				{domain.lastError ??
					(domain.lastCheckedAt ? (
						<>
							Last checked <Ago at={domain.lastCheckedAt} />
						</>
					) : (
						"Not checked yet"
					))}
			</p>
		</li>
	);
}
