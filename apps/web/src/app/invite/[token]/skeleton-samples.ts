import type { InvitePreview } from "@alchemy/shared/permissions";

// Sample data for the invitation page's loading skeleton. Skullet lays the
// real card out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

export const SAMPLE_INVITE: InvitePreview = {
	email: "sample.member@example.com",
	expiresAt: "2099-01-01T00:00:00.000Z",
	gameId: "minecraft-java",
	invitedBy: "Sample owner",
	permissions: ["console.read", "console.write", "power", "files.read"],
	serverName: "Sample survival server",
	status: "pending",
};
