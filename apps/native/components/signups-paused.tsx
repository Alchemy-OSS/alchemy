import type { LocationId } from "@alchemy/shared/plans";
import { SIGNUPS_PAUSED_MESSAGE } from "@alchemy/shared/signups-paused";
import { openBrowserAsync } from "expo-web-browser";
import {
	Button,
	FieldError,
	Input,
	Label,
	Spinner,
	Surface,
	TextField,
	useToast,
} from "heroui-native";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";

import type { CatalogSignups } from "@/hooks/use-waker-locations";
import { api, errorMessage } from "@/lib/api";
import {
	SIGNUPS_WAITLIST_DONE,
	SIGNUPS_WAITLIST_PROMPT,
	SIGNUPS_WAITLIST_TITLE,
	signupsWaitlistBody,
	WAITLIST_PRIVACY_NOTE,
} from "@/lib/signups";
import { webAppUrl } from "@/lib/v5";

import { ENV } from "../src/env";

/** Opens the web `/signup` page, which shows the same waitlist. */
function OpenSignupPage() {
	const { toast } = useToast();
	const url = webAppUrl(ENV.EXPO_PUBLIC_WEB_URL, "/signup");
	const open = useCallback(async () => {
		if (!url) {
			return;
		}
		try {
			await openBrowserAsync(url);
		} catch {
			toast.show({ label: "Couldn't open the page", variant: "danger" });
		}
	}, [toast, url]);
	if (!url) {
		return null;
	}
	return (
		<Button
			accessibilityHint="Opens the sign-up page in the browser"
			onPress={open}
			variant="secondary"
		>
			<Button.Label>Join the waitlist on the website</Button.Label>
		</Button>
	);
}

/** The email field and button that list the address for sign-up news. */
function WaitlistForm({ location }: { location: LocationId }) {
	const [email, setEmail] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const [done, setDone] = useState(false);

	const onEmail = useCallback((value: string) => {
		setEmail(value);
		setError(null);
	}, []);

	const submit = useCallback(async () => {
		const body = signupsWaitlistBody(email, location);
		if (!body) {
			setError("Enter a valid email address");
			return;
		}
		setError(null);
		setPending(true);
		try {
			await api.joinWaitlist(body);
			setDone(true);
		} catch (cause) {
			setError(errorMessage(cause) || "Could not join the waitlist");
		} finally {
			setPending(false);
		}
	}, [email, location]);

	if (done) {
		return (
			<Text
				accessibilityLiveRegion="polite"
				accessibilityRole="text"
				className="text-foreground text-sm"
			>
				{SIGNUPS_WAITLIST_DONE}
			</Text>
		);
	}

	return (
		<View className="gap-3">
			<TextField>
				<Label>{SIGNUPS_WAITLIST_PROMPT}</Label>
				<Input
					autoCapitalize="none"
					autoComplete="email"
					keyboardType="email-address"
					maxLength={254}
					onChangeText={onEmail}
					onSubmitEditing={submit}
					placeholder="you@example.com"
					returnKeyType="send"
					textContentType="emailAddress"
					value={email}
				/>
			</TextField>
			<FieldError isInvalid={!!error}>{error}</FieldError>
			<Button
				accessibilityLabel={pending ? "Joining the waitlist" : "Join waitlist"}
				accessibilityState={{ busy: pending, disabled: pending }}
				isDisabled={pending}
				onPress={submit}
			>
				{pending ? (
					<Spinner color="default" size="sm" />
				) : (
					<Button.Label>Join waitlist</Button.Label>
				)}
			</Button>
			<Text className="text-muted text-xs">{WAITLIST_PRIVACY_NOTE}</Text>
		</View>
	);
}

/**
 * Replaces the sign-up form while sign-ups are paused
 * (`features.signupsPaused`), as the web's `/signup` does: one line that
 * says so and the waitlist. Signing in is unaffected. With Turnstile on,
 * the waitlist needs the web page's widget, so the card links there.
 */
export function SignupsPaused({ signups }: { signups: CatalogSignups }) {
	return (
		<Surface className="rounded-lg p-4" variant="secondary">
			<Text
				accessibilityRole="header"
				className="mb-1 font-medium text-foreground"
			>
				{SIGNUPS_WAITLIST_TITLE}
			</Text>
			<Text className="mb-4 text-muted text-sm">{SIGNUPS_PAUSED_MESSAGE}</Text>
			{signups.location && !signups.needsWeb ? (
				<WaitlistForm location={signups.location} />
			) : (
				<OpenSignupPage />
			)}
		</Surface>
	);
}
