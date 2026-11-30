# Security policy

This MCP server holds your Alchemy API key and hands text from your game
servers to an AI assistant. We take reports about its security seriously and
are grateful to everyone who reports a problem responsibly.

## Reporting a problem

**Do not open a public GitHub issue, pull request or discussion for a security
problem.**

Use GitHub's private vulnerability reporting for this repository: open the
**Security** tab and choose **Report a vulnerability**. Only the maintainers
can read the report. The main repository,
[Alchemy-OSS/alchemy](https://github.com/Alchemy-OSS/alchemy), takes reports the
same way; a problem in the Alchemy platform itself, and not in this MCP
server, belongs there.

We most want to hear about:

- a way to make the server show the API key or a hidden secret value;
- a way to run an action tool while `ALCHEMY_MCP_ACTIONS` is not `1`;
- a way to reach something the server never offers (deleting, restoring,
  billing, members, API keys);
- text from a game server that reaches the assistant without the untrusted
  mark, or past the size caps.

Please include the steps to reproduce it, or a short proof of concept, and
what an attacker could achieve.

Never put a real API key in a report. If a key was exposed, delete it in the
Alchemy panel under Account, API keys, and create a new one.

## What happens next

- We acknowledge your report within 3 business days.
- We confirm or rule out the problem and tell you our assessment and the
  planned fix, usually within 10 business days.
- We ask that you give us a reasonable time to fix the problem, normally up
  to 90 days from your report, before you disclose it publicly.

## Supported versions

Only the latest published version receives security fixes.
