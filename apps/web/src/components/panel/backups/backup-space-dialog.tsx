"use client";

import type { AddonPayWith } from "@alchemy/shared/addon-catalog";
import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
	backupStorageKey,
	initialPayWith,
	PAY_WITH_LABELS,
	quantityPreview,
	quantityProblem,
} from "@/lib/panel/backup-storage";
import { backupStorageApi } from "@/lib/panel/backup-storage-api";

import { usePanel } from "../panel-context";

/** Set extra backup space (GB a month) and, for the first GB, how to pay. */
export function BackupSpaceDialog({
	dto,
	onOpenChange,
	open,
}: {
	dto: BackupStorageDto;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const gbId = useId();
	const payId = useId();
	const [gb, setGb] = useState(String(dto.allowance.extraGb));
	const [payWith, setPayWith] = useState<AddonPayWith | null>(() =>
		initialPayWith(dto)
	);
	const [error, setError] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: (input: { gb: number; payWith?: AddonPayWith }) =>
			backupStorageApi.setQuantity(server.id, input),
		onError: (cause) => setError(errorMessage(cause)),
		onSuccess: (result) => {
			queryClient.setQueryData(backupStorageKey(server.id), result.storage);
			setError(null);
			onOpenChange(false);
			toast.success(
				result.storage.allowance.extraGb > 0
					? `Extra backup space set to ${result.storage.allowance.extraGb} GB`
					: "Extra backup space removed"
			);
		},
	});
	// The way of paying is chosen once, with the first GB.
	const choosePay =
		dto.allowance.extraGb === 0 && dto.addon.payModes.length > 1;
	const preview = quantityPreview(dto, gb);
	const onGb = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setGb(event.target.value),
		[]
	);
	const onPay = useCallback((value: string | null) => {
		if (value === "plan" || value === "credits") {
			setPayWith(value);
		}
	}, []);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			const problem = quantityProblem(dto, gb, payWith);
			if (problem) {
				setError(problem);
				return;
			}
			save.mutate({
				gb: Number(gb.trim()),
				...(payWith && dto.addon.payModes.length > 0 ? { payWith } : {}),
			});
		},
		[dto, gb, payWith, save]
	);
	const onCancel = useCallback(() => onOpenChange(false), [onOpenChange]);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="sm:max-w-md">
				<form className="grid gap-5" onSubmit={onSubmit}>
					<DialogHeader>
						<DialogTitle>Get more backup space</DialogTitle>
						<DialogDescription>
							Extra space for offsite copies of your backups, on top of what
							your plan includes. Set it to 0 to remove it.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={gbId}>Extra space (GB)</Label>
						<Input
							autoFocus
							id={gbId}
							inputMode="numeric"
							max={dto.addon.maxGb ?? undefined}
							min={0}
							onChange={onGb}
							type="number"
							value={gb}
						/>
						{preview ? (
							<p className="text-muted-foreground text-xs">{preview}</p>
						) : null}
					</div>
					{choosePay ? (
						<div className="grid gap-1.5">
							<Label htmlFor={payId}>Pay</Label>
							<Select onValueChange={onPay} value={payWith}>
								<SelectTrigger id={payId}>
									<SelectValue>
										{payWith ? PAY_WITH_LABELS[payWith] : "Choose"}
									</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{dto.addon.payModes.map((mode) => (
										<SelectItem key={mode} value={mode}>
											{PAY_WITH_LABELS[mode]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					) : null}
					{error ? (
						<p className="text-destructive text-sm" role="alert">
							{error}
						</p>
					) : null}
					<DialogFooter>
						<Button onClick={onCancel} type="button" variant="ghost">
							Cancel
						</Button>
						<Button disabled={save.isPending} type="submit">
							{save.isPending ? <Loader2 className="animate-spin" /> : null}
							Save
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
