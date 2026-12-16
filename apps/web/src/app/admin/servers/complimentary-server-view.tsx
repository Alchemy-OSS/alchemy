"use client";

import type { AdminServerSize } from "@alchemy/shared/admin-servers";
import { getOfferedGame } from "@alchemy/shared/game-tier";
import type { GameDefinition } from "@alchemy/shared/games";
import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Gift, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { NotAnOperator } from "@/components/admin/not-an-operator";
import { EulaCheckbox } from "@/components/eula-checkbox";
import { GameIcon } from "@/components/game-icon";
import { LoadingPart } from "@/components/skullet";
import {
	type ComplimentaryDraft,
	complimentaryDraftErrors,
	EMPTY_COMPLIMENTARY_DRAFT,
	providerOf,
	regionSizes,
	sizeSpecText,
	sizeUnfitReason,
	useComplimentaryOptions,
	withProvider,
	withRegion,
} from "@/lib/admin-servers";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { eulaRequiredError, gameEula } from "@/lib/eula";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { rememberServer } from "@/lib/server-cache";

import {
	defaultVariables,
	suggestName,
	validateVariables,
	variableOverrides,
} from "../../deploy/deploy-state";
import { StepConfigure } from "../../deploy/deploy-steps";
import {
	GamePicker,
	ProviderPicker,
	RegionPicker,
	SizePicker,
} from "./complimentary-pickers";
import { PlayerAccessField } from "./player-access-field";

function SummaryLine({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex items-center justify-between gap-4 py-2 text-[13px]">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate text-right">
				{children ?? <span className="text-muted-foreground">Not chosen</span>}
			</dd>
		</div>
	);
}

function NoCloudSetUp() {
	return (
		<Empty className="py-16">
			<EmptyHeader>
				<EmptyTitle>No cloud is set up for complimentary servers</EmptyTitle>
				<EmptyDescription>
					Give the API an Azure sign-in or a Hetzner token, and the address new
					servers use to reach it, then reload this page.
				</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

function OptionsFailed({
	error,
	onRetry,
}: {
	error: unknown;
	onRetry: () => void;
}) {
	return (
		<Empty className="py-16">
			<EmptyHeader>
				<EmptyTitle>Couldn't load the clouds</EmptyTitle>
				<EmptyDescription>{errorMessage(error)}</EmptyDescription>
			</EmptyHeader>
			<EmptyContent>
				<Button onClick={onRetry} variant="outline">
					Try again
				</Button>
			</EmptyContent>
		</Empty>
	);
}

/** The order summary beside the form, with the EULA and the submit button. */
function ComplimentarySummary({
	acceptEula,
	busy,
	closed,
	eulaError,
	game,
	onEulaChange,
	provider,
	region,
	size,
}: {
	acceptEula: boolean;
	busy: boolean;
	closed: boolean;
	eulaError: string | undefined;
	game: GameDefinition | undefined;
	onEulaChange: (accepted: boolean) => void;
	provider: string | undefined;
	region: string | undefined;
	size: AdminServerSize | undefined;
}) {
	const eula = gameEula(game);
	return (
		<aside aria-label="Summary" className="lg:sticky lg:top-20 lg:self-start">
			<div className="rounded-xl bg-card px-5 pt-4 pb-5">
				<h2 className="pb-2 font-medium text-sm">Summary</h2>
				<dl>
					<SummaryLine label="Cloud">{provider}</SummaryLine>
					<SummaryLine label="Region">{region}</SummaryLine>
					<SummaryLine label="Size">
						{size ? sizeSpecText(size) : null}
					</SummaryLine>
					<SummaryLine label="Game">
						{game ? (
							<span className="flex items-center justify-end gap-1.5">
								<GameIcon
									className="size-5 text-muted-foreground"
									gameId={game.id}
								/>
								{game.shortName}
							</span>
						) : null}
					</SummaryLine>
					<SummaryLine label="Players">
						{closed ? "Closed" : "Can join"}
					</SummaryLine>
					<SummaryLine label="Price">Complimentary</SummaryLine>
				</dl>
				{eula ? (
					<div className="mt-4">
						<EulaCheckbox
							checked={acceptEula}
							error={eulaError ?? null}
							eula={eula}
							onCheckedChange={onEulaChange}
						/>
					</div>
				) : null}
				<Button className="mt-4 w-full" disabled={busy} type="submit">
					{busy ? <Loader2 className="animate-spin" /> : null}
					Create server
				</Button>
			</div>
		</aside>
	);
}

/** `/admin/servers`: operators create a server without checkout or billing. */
export function ComplimentaryServerView() {
	const options = useComplimentaryOptions();
	const router = useRouter();
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState<ComplimentaryDraft>(
		EMPTY_COMPLIMENTARY_DRAFT
	);
	const [nameTouched, setNameTouched] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [redirecting, setRedirecting] = useState(false);
	const submittingRef = useRef<boolean>(false);

	const provider = providerOf(options.data, draft.provider);
	const sizes = regionSizes(provider, draft.region);
	const size = sizes.find((s) => s.id === draft.size);
	const region = provider?.regions.find((r) => r.id === draft.region);
	const game = draft.gameId ? getOfferedGame(draft.gameId) : undefined;

	const clear = useCallback((...keys: string[]) => {
		setErrors((current) =>
			Object.fromEntries(
				Object.entries(current).filter(([key]) => !keys.includes(key))
			)
		);
	}, []);
	const selectProvider = useCallback(
		(id: string) => {
			const next = providerOf(options.data, id);
			if (next) {
				setDraft((d) => withProvider(d, next));
				clear("provider", "region", "size");
			}
		},
		[clear, options.data]
	);
	const selectRegion = useCallback(
		(id: string) => {
			setDraft((d) => withRegion(d, provider, id));
			clear("region");
		},
		[clear, provider]
	);
	const selectSize = useCallback(
		(id: string) => {
			setDraft((d) => ({ ...d, size: id }));
			clear("size");
		},
		[clear]
	);
	const selectGame = useCallback(
		(id: string) => {
			const next = getOfferedGame(id);
			if (!next) {
				return;
			}
			setDraft((d) => {
				const chosen = regionSizes(provider, d.region).find(
					(s) => s.id === d.size
				);
				const fits = chosen ? sizeUnfitReason(chosen, next) === null : true;
				return {
					...d,
					acceptEula: d.gameId === next.id ? d.acceptEula : false,
					gameId: next.id,
					name: nameTouched && d.name.trim() ? d.name : suggestName(next),
					size: fits ? d.size : null,
					variables:
						d.gameId === next.id ? d.variables : defaultVariables(next),
				};
			});
			clear("gameId", "name", "acceptEula");
		},
		[clear, nameTouched, provider]
	);
	const changeName = useCallback(
		(name: string) => {
			setNameTouched(true);
			setDraft((d) => ({ ...d, name }));
			clear("name");
		},
		[clear]
	);
	const changeVariable = useCallback((key: string, value: string) => {
		setDraft((d) => ({ ...d, variables: { ...d.variables, [key]: value } }));
	}, []);
	const changeOpen = useCallback((open: boolean) => {
		setDraft((d) => ({ ...d, closed: !open }));
	}, []);
	const changeEula = useCallback(
		(acceptEula: boolean) => {
			setDraft((d) => ({ ...d, acceptEula }));
			clear("acceptEula");
		},
		[clear]
	);

	const create = useMutation({
		mutationFn: api.admin.createServer,
		onError: (error) => {
			submittingRef.current = false;
			if (eulaRequiredError(error)) {
				setDraft((d) => ({ ...d, acceptEula: false }));
			}
			toast.error(errorMessage(error, "Could not create the server"));
		},
		onSuccess: async ({ server }) => {
			setRedirecting(true);
			await queryClient.invalidateQueries({ queryKey: queryKeys.servers });
			rememberServer(queryClient, server);
			toast.success(`${server.name} is being set up`);
			router.push(routes.server(server.id));
		},
	});
	const { mutate } = create;

	const variableErrors = useMemo(
		() => (game ? validateVariables(game, draft.variables) : {}),
		[game, draft.variables]
	);
	const submit = useCallback(
		(event?: React.FormEvent) => {
			event?.preventDefault();
			if (submittingRef.current) {
				return;
			}
			const found = {
				...complimentaryDraftErrors(draft, game),
				...variableErrors,
			};
			if (
				!(game && draft.provider && draft.region && draft.size) ||
				Object.keys(found).length > 0
			) {
				setErrors(found);
				toast.error("Please fix the highlighted fields");
				return;
			}
			submittingRef.current = true;
			mutate({
				...(game.eula ? { acceptEula: true as const } : {}),
				gameId: game.id,
				inbound: draft.closed ? "closed" : "open",
				name: draft.name.trim(),
				provider: draft.provider,
				region: draft.region,
				size: draft.size,
				variables: variableOverrides(game, draft.variables),
			});
		},
		[draft, game, mutate, variableErrors]
	);

	const { refetch } = options;
	const retry = useCallback(() => refetch(), [refetch]);

	if (!(options.isAdmin || options.accountPending)) {
		return <NotAnOperator />;
	}
	const busy = create.isPending || redirecting;
	const providers = options.data?.providers ?? [];
	const failed = options.isError && !options.data;
	return (
		<div className="mx-auto w-full max-w-6xl px-4 pt-10 pb-28 sm:px-6 md:pb-14">
			<div className="mb-8">
				<h1 className="flex items-center gap-2 font-semibold text-2xl tracking-tight">
					<Gift aria-hidden className="size-5 text-muted-foreground" />
					Complimentary server
				</h1>
				<p className="mt-1 text-muted-foreground text-sm">
					No checkout and never billed. It shows up in your servers, where you
					stop or delete it.{" "}
					<Link className="underline" href={routes.admin}>
						Fleet
					</Link>
				</p>
			</div>
			<LoadingPart
				id="admin-servers"
				label="Loading clouds"
				loading={options.loading}
			>
				{failed ? (
					<OptionsFailed error={options.error} onRetry={retry} />
				) : null}
				{failed || providers.length > 0 ? null : <NoCloudSetUp />}
				{providers.length > 0 ? (
					<form
						aria-label="Complimentary server"
						className="grid gap-8 lg:grid-cols-[1fr_320px] lg:gap-12"
						noValidate
						onSubmit={submit}
					>
						<div className="min-w-0 space-y-8">
							<ProviderPicker
								error={errors.provider}
								onSelect={selectProvider}
								providers={providers}
								selected={draft.provider}
							/>
							{provider ? (
								<RegionPicker
									error={errors.region}
									onSelect={selectRegion}
									provider={provider}
									selected={draft.region}
								/>
							) : null}
							{sizes.length > 0 ? (
								<SizePicker
									error={errors.size}
									game={game}
									onSelect={selectSize}
									selected={draft.size}
									sizes={sizes}
								/>
							) : null}
							<GamePicker
								error={errors.gameId}
								onSelect={selectGame}
								selected={draft.gameId}
							/>
							{game ? (
								<StepConfigure
									errors={{ ...errors, ...variableErrors }}
									game={game}
									name={draft.name}
									onNameChange={changeName}
									onVariableChange={changeVariable}
									staticIp={null}
									variables={draft.variables}
								/>
							) : null}
							{game ? (
								<PlayerAccessField
									closed={draft.closed}
									onOpenChange={changeOpen}
								/>
							) : null}
						</div>
						<ComplimentarySummary
							acceptEula={draft.acceptEula}
							busy={busy}
							closed={draft.closed}
							eulaError={errors.acceptEula}
							game={game}
							onEulaChange={changeEula}
							provider={provider?.label}
							region={region?.label}
							size={size}
						/>
					</form>
				) : null}
			</LoadingPart>
		</div>
	);
}
