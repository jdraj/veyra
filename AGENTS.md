# AGENTS.md — veyra

## Scope and branch workflow
- Read this file, README and existing project documentation before making changes; respect more specific nested instructions.
- Treat the repository's current default branch (main) as the stable integration branch. Confirm the base and current state before each task; do not overwrite uncommitted work or force-push.
- Use a separate feature/fix branch or isolated worktree for each scoped request. Never push directly to the default branch.
- Inspect relevant source, tests, and CI; plan changes, implement small coherent diffs, run relevant tests/lint/build, and inspect the diff for secrets and unexpected changes.
- Open a **draft pull request** against the correct base. Include summary, reason, test evidence, limitations, user-facing impact and rollback notes. Attach screenshots or safe visual test artifacts where relevant. Never claim tests passed if not run.
- Do not merge, approve on behalf of the owner, enable auto-merge, release, publish, deploy, or change production services without the owner's separate explicit approval. Some merges trigger production deployment or public releases: disclose that before requesting approval.
- Do not change GitHub permissions, branch protection, Actions secrets, or deployment settings without separate authorization. A draft PR may trigger existing CI/preview checks; inspect workflows before pushing.
- Prefer existing architectural patterns; avoid unnecessary rewrites or dependency upgrades. Keep design and deployment docs current. Use configured automation only with least privilege.
- Keep credentials, environment files (except documented examples), private exports, production backups, and personal data out of Git and test artifacts. Never add secrets to logs, screenshots or pull requests. Use synthetic fixtures.

## Project-specific safeguards
Desktop application: check existing typecheck/test/build scripts and preserve compatibility with user data and updates. The existing GitHub Actions main-branch build publishes installers/releases, so never merge or push to main without approval for that release consequence. Keep installer artifacts in CI or explicitly approved release workflow.

## Definition of done
1. Changes are isolated on a branch and reviewed as a minimal diff.
2. Tests appropriate to the task have actually run, or limitations are stated.
3. Documentation and migration/rollback notes are updated where relevant.
4. Draft PR is ready for the owner; no merge or production write has occurred.
