"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";

import {
	currentConfirmPrompt,
	subscribeConfirmPrompt,
} from "@/lib/confirm-identity";

/** Only admins ever see it, so nobody else downloads it. */
const ConfirmIdentityDialog = dynamic(
	() =>
		import("./confirm-identity-dialog").then(
			(module) => module.ConfirmIdentityDialog
		),
	{ ssr: false }
);

const onServer = () => null;

/** The app's one "Confirm it's you" dialog, opened by a refused request. */
export function ConfirmIdentityHost() {
	const prompt = useSyncExternalStore(
		subscribeConfirmPrompt,
		currentConfirmPrompt,
		onServer
	);
	return prompt ? <ConfirmIdentityDialog prompt={prompt} /> : null;
}
