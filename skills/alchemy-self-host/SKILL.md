---
name: alchemy-self-host
description: Run the open-source Alchemy game server platform yourself. Local development with the local provisioner (no Hetzner, Docker or Polar needed), and deploying the control plane to Hetzner Cloud with the alchemy.run.ts stack. Use when the user wants to self-host, install, develop on or operate their own copy of Alchemy.
---

# Self-host Alchemy

Alchemy is a Bun and Turborepo monorepo: `apps/server` (Hono API with
MongoDB), `apps/web` (Next.js panel), `apps/agent` (daemon on each game VM),
`packages/infra` (Hetzner stacks). Read the self-hosting docs before acting;
every page is Markdown at /docs/self-hosting/<page>.md on the docs site.

## Local development

Needs Bun at the version in the root `package.json` (`packageManager`).
Nothing else: the dev stack downloads its own MongoDB.

```bash
bun install && bun run setup
bun run dev:stack          # keeps running; Ctrl+C stops everything
```

In a second terminal:

```bash
bun run seed
```

- API http://localhost:3000, web http://localhost:3001, mail inbox
  http://127.0.0.1:3999/.
- Game servers run as local child processes, billing is off.
- Seed passwords are printed once and kept in `.dev/seed-credentials.json`.
- Delete `.dev/` to start over.

Guide: /docs/self-hosting/local-development.

## Production on Hetzner

The control plane runs on one Hetzner VM from the root `alchemy.run.ts`
stack. Before deploying, the user needs: two Hetzner projects and tokens
(platform and customers), a domain, MongoDB reachable from the control VM, an
email sender, and Polar products if billing is on.

1. Read /docs/self-hosting/hetzner-and-alchemy and
   /docs/self-hosting/platform-stack in full.
2. Help the user set the variables listed there in their own shell. Never ask
   for tokens or secrets in the chat, and never write them into files that are
   committed.
3. The user runs the deploy command from the platform stack page:

```bash
bun packages/infra/node_modules/alchemy/bin/cli.js deploy --config alchemy.run.ts --stage prod --yes
```

4. Then `https://app.<domain>` serves the panel and `https://api.<domain>` the
   API. That API address is what `ALCHEMY_API_URL` is for agents.

Before going live, walk through /docs/self-hosting/launch-runbook. For
backups and recovery see /docs/self-hosting/disaster-recovery, for settings
/docs/self-hosting/configuration.

## Rules

- Deploying creates paid Hetzner resources on the user's account. Say so and
  get a yes before the user runs a deploy or destroy.
- A destroy of the platform stack keeps the state Volume unless
  `PLATFORM_DESTROY_STATE=true`. Never set that without the user's explicit
  request.
