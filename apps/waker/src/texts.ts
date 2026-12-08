/**
 * Player-facing texts for `disabled` assignments (v4 F10). The control
 * plane says why a server will not wake (`WakerAssignment.disabledReason`);
 * older control planes send no reason, and those servers keep the v2 texts.
 * While the control plane pauses starts (`SERVER_STARTS_PAUSED`), a
 * sleeping server shows the pause text.
 */
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";
import type { WakeDisabledReason } from "@alchemy/shared/waker";
import { WAKER_TEXT } from "@alchemy/shared/waker";

/**
 * Why a server stays asleep, as players are told: the control plane's
 * reason for the server, or the pause of all starts.
 */
export type SleepReason = WakeDisabledReason | "starts_paused";

/** First MOTD line of a server that will not wake on join. */
export const ASLEEP_MOTD = "💤 Sleeping";

/** Why a disabled server stays asleep, for a disconnect / reject / MOTD line. */
export function disabledText(reason: SleepReason): string {
	if (reason === "starts_paused") {
		return STARTS_PAUSED_MESSAGE;
	}
	return reason === "trial_exhausted"
		? WAKER_TEXT.trialExhausted
		: WAKER_TEXT.wakeDisabled;
}
