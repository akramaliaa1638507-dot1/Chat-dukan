# ChatDukan (temporary name)

Multi-tenant AI commerce SaaS. Read PROJECT-BRIEF.md first.

Folders: backend, frontend (web), mobile, shared, supabase, docs.
Every feature is built for backend, web and mobile in the same phase.

## Commands (from the repository root)

- `pnpm install`
- `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm lint`
- Backend: `pnpm --filter @chatdukan/backend dev`
- Web: `pnpm --filter @chatdukan/web dev`
- Mobile: `pnpm --filter @chatdukan/mobile start`

Needs Node 22 and pnpm 9 (see `.nvmrc`, `packageManager`). Status: phase 2 to 4A code was written without internet and has not been installed, built or run. See the newest CHANGES-phase-*.md.

## GitHub settings the owner must switch on (not possible from code)

1. Branch protection on `main`: require a pull request and the `check` and `secrets` CI jobs to pass; block force pushes.
2. Enable Dependabot alerts and secret scanning in repository security settings.
3. After the first CI run, download the `pnpm-lock` artifact, commit `pnpm-lock.yaml`, then change CI to `pnpm install --frozen-lockfile`.
