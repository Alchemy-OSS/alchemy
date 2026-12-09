"use client";

import { Chat, useChat } from "@ai-sdk/react";
import {
	Alert,
	AlertAction,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Bubble, BubbleContent } from "@alchemy/ui/components/bubble";
import { Button } from "@alchemy/ui/components/button";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupTextarea,
} from "@alchemy/ui/components/input-group";
import {
	Message,
	MessageContent,
	MessageHeader,
} from "@alchemy/ui/components/message";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "@alchemy/ui/components/message-scroller";
import {
	DefaultChatTransport,
	getToolName,
	isToolUIPart,
	lastAssistantMessageIsCompleteWithApprovalResponses,
	type UIMessage,
} from "ai";
import {
	AlertTriangle,
	ArrowUp,
	Loader2,
	RotateCw,
	Square,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";

import { api } from "@/lib/api";
import { BRAND } from "@/lib/branding";
import { isImeComposing } from "@/lib/ime";
import { suggestedPrompts } from "@/lib/panel/game-helpers";
import { usePanel } from "../panel-context";
import { ToolCard } from "./tool-card";

/**
 * The Markdown renderer is the heaviest part of this tab and no answer exists
 * at first paint: it loads right after the tab shows (see `AssistantTab`).
 */
const loadMarkdown = () => import("./assistant-markdown");
const LazyMarkdown = lazy(loadMarkdown);

/** An answer as Markdown, or as plain text for the moment the renderer is still loading. */
function AnswerText({ streaming, text }: { streaming: boolean; text: string }) {
	return (
		<Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
			<LazyMarkdown streaming={streaming} text={text} />
		</Suspense>
	);
}

/** One Chat per server, kept for the page session so switching tabs keeps the conversation. */
const chats = new Map<string, Chat<UIMessage>>();

function chatFor(serverId: string): Chat<UIMessage> {
	let chat = chats.get(serverId);
	if (!chat) {
		chat = new Chat<UIMessage>({
			id: `server-assistant-${serverId}`,
			// Resume the run once every pending tool approval has been answered.
			sendAutomaticallyWhen:
				lastAssistantMessageIsCompleteWithApprovalResponses,
			transport: new DefaultChatTransport({
				api: api.aiUrl(serverId),
				credentials: "include",
			}),
		});
		chats.set(serverId, chat);
	}
	return chat;
}

type ApprovalResponder = (response: { approved: boolean; id: string }) => void;

function MessageParts({
	message,
	onApprovalResponse,
	streaming,
}: {
	message: UIMessage;
	onApprovalResponse: ApprovalResponder;
	streaming: boolean;
}) {
	return (
		<>
			{message.parts.map((part, index) => {
				const key = `${message.id}-${index}`;
				if (part.type === "text") {
					if (!part.text) {
						return null;
					}
					return message.role === "user" ? (
						<p className="whitespace-pre-wrap" key={key}>
							{part.text}
						</p>
					) : (
						<AnswerText key={key} streaming={streaming} text={part.text} />
					);
				}
				if (part.type === "reasoning" && part.text) {
					return (
						<details
							className="motion-details text-muted-foreground text-xs"
							key={key}
						>
							<summary className="cursor-pointer select-none">
								Reasoning
							</summary>
							<p className="mt-1 whitespace-pre-wrap">{part.text}</p>
						</details>
					);
				}
				if (isToolUIPart(part)) {
					return (
						<ToolCard
							key={key}
							name={getToolName(part)}
							onApprovalResponse={onApprovalResponse}
							part={part}
						/>
					);
				}
				return null;
			})}
		</>
	);
}

function SuggestionButton({
	prompt,
	onPick,
	disabled,
}: {
	prompt: string;
	onPick: (prompt: string) => void;
	disabled: boolean;
}) {
	const onClick = useCallback(() => onPick(prompt), [onPick, prompt]);
	return (
		<button
			className="rounded-md bg-card px-3 py-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50"
			disabled={disabled}
			onClick={onClick}
			type="button"
		>
			{prompt}
		</button>
	);
}

/** Max characters of a `?prompt=` prefill (the textarea's own limit). */
const PROMPT_MAX_CHARS = 8000;

/**
 * Prefills the input from `?prompt=` (v7 P1 "Explain with assistant") and
 * drops the param so a reload doesn't prefill again. Never sends by itself.
 */
function PromptPrefill({ onPrompt }: { onPrompt: (prompt: string) => void }) {
	const searchParams = useSearchParams();
	const router = useRouter();
	const pathname = usePathname();
	const prompt = searchParams.get("prompt");
	useEffect(() => {
		if (!prompt) {
			return;
		}
		onPrompt(prompt.slice(0, PROMPT_MAX_CHARS));
		router.replace(pathname as Parameters<typeof router.replace>[0], {
			scroll: false,
		});
	}, [onPrompt, pathname, prompt, router]);
	return null;
}

export function AssistantTab() {
	const { server, game } = usePanel();
	const [input, setInput] = useState("");
	useEffect(() => {
		// Start the renderer's download now, so the first answer renders as
		// Markdown at once. A failure shows up where an answer renders.
		loadMarkdown().catch(() => undefined);
	}, []);
	const {
		messages,
		sendMessage,
		status,
		stop,
		error,
		regenerate,
		setMessages,
		clearError,
		addToolApprovalResponse,
	} = useChat({ chat: chatFor(server.id) });
	const awaitingApproval =
		messages
			.at(-1)
			?.parts.some(
				(part) => isToolUIPart(part) && part.state === "approval-requested"
			) ?? false;
	const running = status === "submitted" || status === "streaming";
	const busy = running || awaitingApproval;
	const agentOnline = server.agentConnected && server.status === "active";

	const send = useCallback(
		(text: string) => {
			const trimmed = text.trim();
			if (!trimmed || busy) {
				return;
			}
			clearError();
			sendMessage({ text: trimmed });
			setInput("");
		},
		[busy, clearError, sendMessage]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			send(input);
		},
		[input, send]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLTextAreaElement>) => {
			if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event)) {
				event.preventDefault();
				event.currentTarget.form?.requestSubmit();
			}
		},
		[]
	);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLTextAreaElement>) =>
			setInput(event.target.value),
		[]
	);
	const reset = useCallback(() => {
		stop();
		setMessages([]);
		clearError();
	}, [clearError, setMessages, stop]);
	const onApprovalResponse = useCallback<ApprovalResponder>(
		({ approved, id }) => {
			clearError();
			addToolApprovalResponse({
				approved,
				id,
				reason: approved ? undefined : "The server owner denied this action.",
			});
		},
		[addToolApprovalResponse, clearError]
	);
	const retry = useCallback(() => {
		clearError();
		regenerate();
	}, [clearError, regenerate]);

	return (
		<MessageScrollerProvider>
			<Suspense fallback={null}>
				<PromptPrefill onPrompt={setInput} />
			</Suspense>
			<div className="flex h-[70vh] min-h-[28rem] flex-col rounded-xl bg-card">
				<header className="flex items-center justify-between gap-3 px-4 py-2.5">
					<div className="min-w-0">
						<h2 className="font-medium text-sm">{BRAND.name}</h2>
						<p className="truncate text-muted-foreground text-xs">
							Your AI for {server.name}: it reads logs, edits configs and runs
							commands.
						</p>
					</div>
					<Button
						disabled={messages.length === 0 && !busy}
						onClick={reset}
						size="sm"
						variant="ghost"
					>
						<RotateCw /> New chat
					</Button>
				</header>

				<div className="mx-2 min-h-0 flex-1 overflow-hidden rounded-lg bg-background">
					{messages.length === 0 ? (
						<div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-4 overflow-auto px-4 py-6 text-center">
							<div className="space-y-1">
								<h3 className="font-medium text-sm">
									Ask anything about your {game.shortName} server
								</h3>
								<p className="text-muted-foreground text-xs">
									It shows every action it takes on your server.
								</p>
							</div>
							<div className="grid w-full gap-2 sm:grid-cols-2">
								{suggestedPrompts(game.id).map((prompt) => (
									<SuggestionButton
										disabled={busy}
										key={prompt}
										onPick={send}
										prompt={prompt}
									/>
								))}
							</div>
						</div>
					) : (
						<MessageScroller>
							<MessageScrollerViewport>
								<MessageScrollerContent
									aria-busy={running}
									className="mx-auto w-full max-w-3xl px-4 py-6"
								>
									{messages.map((message, index) => {
										const isUser = message.role === "user";
										const streaming =
											status === "streaming" &&
											!isUser &&
											index === messages.length - 1;
										return (
											<MessageScrollerItem
												key={message.id}
												scrollAnchor={isUser}
											>
												<Message align={isUser ? "end" : "start"}>
													<MessageContent>
														<MessageHeader>
															{isUser ? "You" : BRAND.name}
														</MessageHeader>
														<Bubble
															align={isUser ? "end" : "start"}
															variant={isUser ? "default" : "secondary"}
														>
															<BubbleContent className="space-y-2">
																<MessageParts
																	message={message}
																	onApprovalResponse={onApprovalResponse}
																	streaming={streaming}
																/>
															</BubbleContent>
														</Bubble>
													</MessageContent>
												</Message>
											</MessageScrollerItem>
										);
									})}
									{status === "submitted" ? (
										<MessageScrollerItem>
											<Message align="start">
												<MessageContent>
													<Bubble variant="secondary">
														<BubbleContent className="flex items-center gap-2">
															<Loader2 className="size-3.5 animate-spin" />
															Thinking…
														</BubbleContent>
													</Bubble>
												</MessageContent>
											</Message>
										</MessageScrollerItem>
									) : null}
									<MessageScrollerItem scrollAnchor />
								</MessageScrollerContent>
							</MessageScrollerViewport>
							<MessageScrollerButton />
						</MessageScroller>
					)}
				</div>

				<footer className="space-y-2 px-4 py-3">
					{error ? (
						<Alert variant="destructive">
							<AlertTriangle />
							<AlertTitle>{BRAND.name} hit an error</AlertTitle>
							<AlertDescription>
								{error.message || "Request failed"}
							</AlertDescription>
							<AlertAction>
								<Button onClick={retry} size="xs" variant="outline">
									Retry
								</Button>
							</AlertAction>
						</Alert>
					) : null}
					{agentOnline ? null : (
						<p className="text-muted-foreground text-xs">
							The server is offline, so {BRAND.name} can't read live console
							output or files right now.
						</p>
					)}
					<form className="mx-auto w-full max-w-3xl" onSubmit={onSubmit}>
						<InputGroup>
							<InputGroupTextarea
								aria-label={`Message ${BRAND.name}`}
								autoComplete="off"
								className="max-h-32 min-h-14"
								maxLength={8000}
								name="prompt"
								onChange={onChange}
								onKeyDown={onKeyDown}
								placeholder={
									awaitingApproval
										? "Approve or deny the pending action first"
										: "e.g. Why is my server lagging?"
								}
								rows={1}
								value={input}
							/>
							<InputGroupAddon align="block-end" className="pt-1">
								<span className="text-[10px] text-muted-foreground">
									Enter to send · Shift+Enter for a new line
								</span>
								{running ? (
									<InputGroupButton
										className="ml-auto"
										onClick={stop}
										size="icon-sm"
										type="button"
										variant="outline"
									>
										<Square />
										<span className="sr-only">Stop</span>
									</InputGroupButton>
								) : (
									<InputGroupButton
										className="ml-auto"
										disabled={!input.trim() || awaitingApproval}
										size="icon-sm"
										type="submit"
										variant="default"
									>
										<ArrowUp />
										<span className="sr-only">Send</span>
									</InputGroupButton>
								)}
							</InputGroupAddon>
						</InputGroup>
					</form>
				</footer>
			</div>
		</MessageScrollerProvider>
	);
}
