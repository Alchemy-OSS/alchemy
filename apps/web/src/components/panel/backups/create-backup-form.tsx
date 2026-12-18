"use client";

import type { BackupsResponse } from "@alchemy/shared/backups-offsite";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	useIsMutating,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import {
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { addCreatedBackup } from "@/lib/panel/backups";
import { panelKeys } from "@/lib/panel/queries";
import { createBackupKey } from "@/lib/panel/server-writes";

import { usePanel } from "../panel-context";

/** What the empty state, the shortcuts and the command palette can ask of the form. */
export interface CreateControls {
	create: () => boolean;
	focusName: () => boolean;
}

function defaultBackupName() {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/** Name, "Copy offsite" when the platform offers it, and the create button. */
export function CreateBackupForm({
	controls,
	disabled,
	view,
}: {
	controls: RefObject<CreateControls | null>;
	disabled: boolean;
	/** Missing while the list loads: the form holds its place until then. */
	view: BackupsResponse | undefined;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const checkboxId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const [name, setName] = useState(defaultBackupName);
	const [offsite, setOffsite] = useState(true);
	const key = panelKeys.backups(server.id);
	const offerOffsite = view?.offsite.enabled === true;
	const slotsFull =
		offerOffsite && view.offsite.slotsUsed >= view.offsite.slots;
	const create = useMutation({
		mutationFn: (input: { name: string; offsite?: boolean }) =>
			api.backups.create(server.id, input),
		mutationKey: createBackupKey(server.id),
		onError: (error) => toast.error(`Backup failed: ${errorMessage(error)}`),
		onSuccess: (record, input) => {
			if (record) {
				queryClient.setQueryData<BackupsResponse>(key, (prev) =>
					addCreatedBackup(prev, record)
				);
			} else {
				queryClient.invalidateQueries({ queryKey: key });
			}
			toast.success(`Backup "${input.name}" started`);
			setName(defaultBackupName());
		},
	});
	const trimmed = name.trim();
	const nameValid = trimmed.length >= 1 && trimmed.length <= 100;
	const onNameChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const onOffsite = useCallback((checked: boolean) => setOffsite(checked), []);
	// A backup the command menu started counts too.
	const creating = useIsMutating({ mutationKey: createBackupKey(server.id) });
	const pending = create.isPending || creating > 0;
	const { mutate } = create;
	const submit = useCallback(() => {
		if (!nameValid || pending || disabled) {
			return false;
		}
		mutate(
			offerOffsite
				? { name: trimmed, offsite: offsite && !slotsFull }
				: { name: trimmed }
		);
		return true;
	}, [
		disabled,
		mutate,
		nameValid,
		offerOffsite,
		offsite,
		pending,
		slotsFull,
		trimmed,
	]);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			submit();
		},
		[submit]
	);
	useEffect(() => {
		controls.current = {
			create: submit,
			focusName: () => {
				const input = inputRef.current;
				if (!input || input.disabled) {
					return false;
				}
				input.focus();
				input.select();
				return true;
			},
		};
		return () => {
			controls.current = null;
		};
	}, [controls, submit]);
	return (
		<form
			className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end"
			onSubmit={onSubmit}
		>
			<Input
				aria-label="Backup name"
				className="h-8 min-w-40 flex-1 lg:w-56 lg:flex-none"
				disabled={disabled}
				maxLength={100}
				onChange={onNameChange}
				ref={inputRef}
				value={view ? name : ""}
			/>
			<Button
				disabled={!nameValid || pending || disabled}
				size="sm"
				title="Create backup (N)"
				type="submit"
			>
				{pending ? <Loader2 className="animate-spin" /> : <Plus />}
				Create backup
			</Button>
			{offerOffsite ? (
				<div className="flex items-center gap-2 max-sm:w-full lg:-order-1">
					<Checkbox
						checked={offsite && !slotsFull}
						disabled={disabled || slotsFull}
						id={checkboxId}
						onCheckedChange={onOffsite}
					/>
					<Label className="font-normal text-[13px]" htmlFor={checkboxId}>
						Copy offsite
					</Label>
				</div>
			) : null}
		</form>
	);
}
