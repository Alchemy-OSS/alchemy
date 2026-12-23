"use client";

import { Button } from "@alchemy/ui/components/button";
import { DialogFooter } from "@alchemy/ui/components/dialog";
import { KeyRound, Loader2, Smartphone } from "lucide-react";
import { type ComponentType, useCallback, useEffect, useState } from "react";

import { BackupCodes } from "@/components/account/backup-codes";
import {
	PasskeyForm,
	type PasskeyFormValues,
} from "@/components/account/passkey-dialog";
import { StepHeader, StepsOnPage } from "@/components/account/step-parts";
import {
	type Flow,
	PasswordStep,
	ScanStep,
} from "@/components/account/two-factor-steps";
import { useAsyncAction } from "@/components/account/use-async-action";
import {
	usePasskeys,
	usePasskeysSupported,
} from "@/components/account/use-passkeys";
import { createRecoveryCodes } from "@/lib/step-up";
import { useAccount } from "@/lib/use-billing";

import { GateCard } from "./gate-card";

type Step =
	| Exclude<Flow, { step: "closed" }>
	/** The passkey is there, its recovery codes are not. */
	| { step: "make-codes" }
	| { step: "choose" }
	| { step: "passkey" };

const CHOOSE: Step = { step: "choose" };
const CODES_INTRO =
	"Save these codes somewhere safe, like a password manager. Each one lets you in once if you lose your device. They won't be shown again.";

function Choice({
	description,
	icon: Icon,
	onPick,
	title,
}: {
	description: string;
	icon: ComponentType<{ className?: string }>;
	onPick: () => void;
	title: string;
}) {
	return (
		<Button
			className="h-auto w-full justify-start gap-3 whitespace-normal p-4 text-left"
			onClick={onPick}
			variant="outline"
		>
			<Icon className="size-5 self-start text-muted-foreground" />
			<span className="grid gap-0.5">
				<span>{title}</span>
				<span className="font-normal text-muted-foreground">{description}</span>
			</span>
		</Button>
	);
}

function ChooseStep({
	onApp,
	onLater,
	onPasskey,
}: {
	onApp: () => void;
	onLater?: () => void;
	onPasskey: () => void;
}) {
	const passkeys = usePasskeysSupported();
	return (
		<div className="grid gap-3">
			<Choice
				description="Type a 6-digit code from an app like 1Password, Google Authenticator or Authy."
				icon={Smartphone}
				onPick={onApp}
				title="Authenticator app"
			/>
			{passkeys ? (
				<Choice
					description="Use your fingerprint, face, PIN or a security key."
					icon={KeyRound}
					onPick={onPasskey}
					title="Passkey"
				/>
			) : null}
			{onLater ? (
				<DialogFooter>
					<Button onClick={onLater} variant="ghost">
						Not now
					</Button>
				</DialogFooter>
			) : null}
		</div>
	);
}

/** Only when the codes could not be made right after the passkey. */
function MakeCodesStep({ onCodes }: { onCodes: (codes: string[]) => void }) {
	const { error, pending, run } = useAsyncAction();
	const create = useCallback(
		() => run(async () => onCodes(await createRecoveryCodes())),
		[onCodes, run]
	);
	return (
		<div className="grid gap-4">
			<StepHeader
				description="Your passkey is saved. One thing is left: codes that let you in if you lose your device."
				title="Create your recovery codes"
			/>
			{error ? (
				<p className="text-destructive text-xs" role="alert">
					{error}
				</p>
			) : null}
			<DialogFooter>
				<Button disabled={pending} onClick={create}>
					{pending ? <Loader2 className="animate-spin" /> : null}
					Create recovery codes
				</Button>
			</DialogFooter>
		</div>
	);
}

function CodesStep({
	codes,
	onDone,
}: {
	codes: readonly string[];
	onDone: () => Promise<void>;
}) {
	const email = useAccount().data?.user.email ?? "";
	const { pending, run } = useAsyncAction();
	const finish = useCallback(() => run(onDone), [onDone, run]);
	return (
		<div className="grid gap-4">
			<StepHeader
				description="They are your way in when you lose your device."
				title="Save your recovery codes"
			/>
			<BackupCodes codes={codes} email={email} intro={CODES_INTRO} />
			<DialogFooter>
				<Button disabled={pending} onClick={finish}>
					{pending ? <Loader2 className="animate-spin" /> : null}
					I saved my codes
				</Button>
			</DialogFooter>
		</div>
	);
}

/**
 * Stands in for the admin page of an admin without a second step (#119):
 * add an authenticator app or a passkey, save the recovery codes, and the
 * page they opened follows. It uses the calls of Account → Security, so the
 * API checks every step the same way.
 */
export function SecondStepSetup({
	onBusy,
	onDone,
	onLater,
}: {
	/**
	 * True from the first choice on: the parent keeps showing this even once
	 * the account has its method, or the codes would be gone before anybody
	 * saved them.
	 */
	onBusy: (busy: boolean) => void;
	/** The codes are saved; resolves when the admin page can open. */
	onDone: () => Promise<void>;
	/** Back to the admin page, while it is still open without one. */
	onLater?: () => void;
}) {
	const { onAdd } = usePasskeys();
	const [step, setStep] = useState<Step>(CHOOSE);
	const busy = step.step !== "choose";
	useEffect(() => onBusy(busy), [busy, onBusy]);

	const onFlow = useCallback(
		(next: Flow) => setStep(next.step === "closed" ? CHOOSE : next),
		[]
	);
	const back = useCallback(() => setStep(CHOOSE), []);
	const startApp = useCallback(
		() => setStep({ action: "enable", step: "password" }),
		[]
	);
	const startPasskey = useCallback(() => setStep({ step: "passkey" }), []);
	const showCodes = useCallback(
		(backupCodes: string[]) =>
			setStep({ backupCodes, reason: "enabled", step: "codes" }),
		[]
	);
	const addPasskey = useCallback(
		async ({ name, password }: PasskeyFormValues) => {
			await onAdd(name ?? "", password);
			// The passkey is saved: a failure from here on is about the codes.
			await createRecoveryCodes().then(showCodes, () =>
				setStep({ step: "make-codes" })
			);
		},
		[onAdd, showCodes]
	);
	// The form also closes after it is done, when the codes are up already.
	const closePasskey = useCallback(
		() => setStep((now) => (now.step === "passkey" ? CHOOSE : now)),
		[]
	);

	return (
		<GateCard
			description="Admins sign in with an authenticator app or a passkey on top of their password. Set one up and the page you opened comes next."
			title="Set up your second step"
		>
			<StepsOnPage>
				{step.step === "choose" ? (
					<ChooseStep
						onApp={startApp}
						onLater={onLater}
						onPasskey={startPasskey}
					/>
				) : null}
				{step.step === "password" ? (
					<PasswordStep action={step.action} onCancel={back} onDone={onFlow} />
				) : null}
				{step.step === "scan" ? (
					<ScanStep
						backupCodes={step.backupCodes}
						onCancel={back}
						onDone={onFlow}
						totpURI={step.totpURI}
					/>
				) : null}
				{step.step === "passkey" ? (
					<PasskeyForm
						askPassword
						confirmLabel="Continue"
						description="Name it after the device or key it lives on. Your browser asks you to confirm next."
						initialName=""
						onClose={closePasskey}
						onSubmit={addPasskey}
						title="Add a passkey"
					/>
				) : null}
				{step.step === "make-codes" ? (
					<MakeCodesStep onCodes={showCodes} />
				) : null}
				{step.step === "codes" ? (
					<CodesStep codes={step.backupCodes} onDone={onDone} />
				) : null}
			</StepsOnPage>
		</GateCard>
	);
}
