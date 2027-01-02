"use client";

import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsPanels,
	TabsTrigger,
} from "@alchemy/ui/components/tabs";
import { BookOpen } from "lucide-react";

import { CopyButton } from "@/components/copy-button";
import {
	AGENT_CLIENTS,
	agentApiUrl,
	agentSnippet,
	MCP_ON_NPM,
} from "@/lib/agent-connect";
import { SERVER_URL } from "@/lib/api-request";
import { docsHref } from "@/lib/site";

const MCP_DOCS_URL = docsHref("/docs/ai-agents/mcp");
const API_URL = agentApiUrl(SERVER_URL);
const SNIPPETS = AGENT_CLIENTS.map((client) => ({
	client,
	...agentSnippet(client, SERVER_URL),
}));

/**
 * Account, API keys: how to connect Claude, Cursor, Codex and other agents
 * through the Alchemy MCP server. Shows the API address, never a key.
 */
export function ConnectAgentCard() {
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Connect an AI agent</CardTitle>
				<CardDescription>
					Let Claude, Cursor, Codex or another AI agent check on your servers.
					Create a key above, then add this to your agent. Paste the key only
					into your agent's settings, never into a chat. The agent can only look
					until you turn on actions.{" "}
					{MCP_DOCS_URL ? (
						<a
							className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
							href={MCP_DOCS_URL}
						>
							<BookOpen className="size-3" /> Agent guide
						</a>
					) : null}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid grid-cols-1 gap-4">
				{MCP_ON_NPM ? null : (
					<p className="text-sm">
						The Alchemy MCP server is not on npm yet, so these settings do not
						work today. Until its first release, agents can use the API with
						your key.
					</p>
				)}
				<div className="grid gap-1">
					<span className="text-[13px] text-muted-foreground">API address</span>
					<div className="flex items-center gap-1 rounded-md border px-3 py-2">
						<code className="min-w-0 flex-1 break-all font-mono text-sm">
							{API_URL}
						</code>
						<CopyButton label="Copy address" value={API_URL} />
					</div>
				</div>
				<Tabs defaultValue={AGENT_CLIENTS[0]}>
					<TabsList className="max-w-full justify-start overflow-x-auto">
						{SNIPPETS.map((snippet) => (
							<TabsTrigger key={snippet.client} value={snippet.client}>
								{snippet.label}
							</TabsTrigger>
						))}
					</TabsList>
					<TabsPanels>
						{SNIPPETS.map((snippet) => (
							<TabsContent
								className="grid gap-2"
								key={snippet.client}
								value={snippet.client}
							>
								<p className="text-muted-foreground text-sm">{snippet.where}</p>
								<div className="flex items-start gap-1 rounded-md border px-3 py-2">
									<pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs">
										{snippet.text}
									</pre>
									<CopyButton
										label={`Copy ${snippet.label} config`}
										value={snippet.text}
									/>
								</div>
								<p className="text-muted-foreground text-xs">
									{snippet.keyHint}
								</p>
							</TabsContent>
						))}
					</TabsPanels>
				</Tabs>
			</CardContent>
		</Card>
	);
}
