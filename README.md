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

Needs Node 22 and pnpm 9 (see `.nvmrc`, `packageManager`). Status: the code has never been installed, built or run by Claude (no internet in its sandbox). CI on GitHub does that: see `docs/07-ci-guide.md` (first run: workflow Lockfile, then CI). See the newest CHANGES-phase-*.md.

## GitHub settings the owner must switch on (not possible from code)

1. Branch protection on `main`: require a pull request and the `ci-ok` check; block force pushes.
2. Settings, Actions, General: allow GitHub Actions to create pull requests (the Lockfile workflow uses it).
3. Enable Dependabot alerts and secret scanning in repository security settings.
