/**
 * The crash-loop rule of the agent: after a crash, or when a running game
 * stops answering and its setting says restart, the agent restarts it at
 * most {@link MAX_CRASH_RESTARTS} times within {@link CRASH_WINDOW_MS},
 * then stops trying. The control plane's `server.crash_loop` notification,
 * the panel's hints and the agent's console lines all read it from here.
 */

/** Window of the crash-loop rule. */
export const CRASH_WINDOW_MS = 10 * 60 * 1000;

/** Automatic restarts allowed within {@link CRASH_WINDOW_MS}. */
export const MAX_CRASH_RESTARTS = 3;

/** The window in words for messages ("10 minutes"). */
export const CRASH_WINDOW_TEXT = `${CRASH_WINDOW_MS / 60_000} minutes`;
