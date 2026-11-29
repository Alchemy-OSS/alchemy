"use client";

import {
	gameHasJavaRuntime,
	JAVA_RUNTIME_VARIABLE,
	type JavaRuntimeChoice,
} from "@alchemy/shared/java-runtime";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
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
import type { Route } from "next";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	currentJavaChoice,
	JAVA_RUNTIME_ANCHOR,
	JAVA_RUNTIME_QUERY,
	javaChoiceFromQuery,
	javaRuntimeOptions,
	searchWithoutJavaQuery,
} from "@/lib/panel/java-runtime";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "../panel-context";

/**
 * pt-java: the Java version a Minecraft Java server runs on, next to the
 * Version card. Saved as the `JAVA_RUNTIME` startup variable through the
 * normal server update (needs `settings`); applies on the next start.
 */
export function JavaRuntimeCard() {
	const { server, game, can } = usePanel();
	const queryClient = useQueryClient();
	const selectId = useId();
	const searchParams = useSearchParams();
	const router = useRouter();
	const pathname = usePathname();
	const values = server.variables;
	const current = currentJavaChoice(values);
	const [choice, setChoice] = useState<JavaRuntimeChoice>(
		() => javaChoiceFromQuery(searchParams.get(JAVA_RUNTIME_QUERY)) ?? current
	);
	// When the saved choice changes (a save here or elsewhere), show it; the
	// crash link's query only preselects on the first visit.
	const [shown, setShown] = useState(current);
	if (shown !== current) {
		setShown(current);
		setChoice(current);
	}
	const options = useMemo(
		() => javaRuntimeOptions(game, values),
		[game, values]
	);
	const selected = options.find((option) => option.value === choice);

	const save = useMutation({
		mutationFn: () =>
			api.updateServer(server.id, {
				// An empty value resets the variable to its default ("auto").
				variables: { [JAVA_RUNTIME_VARIABLE]: choice === "auto" ? "" : choice },
			}),
		onError: (error) =>
			toast.error(`Could not change Java: ${errorMessage(error)}`),
		onSuccess: (next) => {
			// Drop the crash link's `?java=` so a reload shows what is saved.
			if (searchParams.has(JAVA_RUNTIME_QUERY)) {
				router.replace(
					`${pathname}${searchWithoutJavaQuery(searchParams.toString())}` as Route,
					{ scroll: false }
				);
			}
			queryClient.setQueryData(queryKeys.server(server.id), next);
			toast.success(
				`Saved. ${selected?.label ?? "Java"} is used the next time the server starts.`
			);
		},
	});
	const onChoice = useCallback((value: JavaRuntimeChoice | null) => {
		if (value) {
			setChoice(value);
		}
	}, []);
	const onSave = useCallback(() => save.mutate(), [save]);
	const labelOf = useCallback(
		(value: JavaRuntimeChoice) =>
			options.find((option) => option.value === value)?.label ?? value,
		[options]
	);

	if (!(gameHasJavaRuntime(game) && can("settings"))) {
		return null;
	}
	const blocked = selected?.disabledReason ?? null;
	const canSave = choice !== current && blocked === null && !save.isPending;
	return (
		<Card className="scroll-mt-32" id={JAVA_RUNTIME_ANCHOR}>
			<CardHeader>
				<CardTitle>Java</CardTitle>
				<CardDescription>
					The Java version the server runs on. Automatic picks the one your
					Minecraft version needs. Older modpacks may need an older Java.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid max-w-md gap-1.5 py-4">
				<Label htmlFor={selectId}>Java version</Label>
				<Select onValueChange={onChoice} value={choice}>
					<SelectTrigger className="w-full" id={selectId}>
						<SelectValue>{labelOf}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{options.map((option) => (
							<SelectItem
								disabled={option.disabledReason !== null}
								key={option.value}
								value={option.value}
							>
								{option.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{blocked ? <p className="text-destructive text-xs">{blocked}</p> : null}
				{options.some(
					(option) => option.disabledReason !== null && option.value !== choice
				) ? (
					<p className="text-muted-foreground text-xs">
						Java 8 and Java 16 cannot download CurseForge modpacks here.
					</p>
				) : null}
			</CardContent>
			<CardFooter className="justify-between gap-2">
				<p className="text-muted-foreground text-xs">
					Applies the next time the server starts. A running server keeps going.
				</p>
				<Button disabled={!canSave} onClick={onSave}>
					{save.isPending ? <Loader2 className="animate-spin" /> : null}
					Save
				</Button>
			</CardFooter>
		</Card>
	);
}
