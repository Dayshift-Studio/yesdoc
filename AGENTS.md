# Working on YesDoc

Codex is the primary workspace for product decisions, implementation, test selection, release preparation and verification. Keep changes in one integration branch. Start by checking the current branch, working tree and upstream. Preserve unrelated local work. The homepage prototype files are design references. The shipped site lives in `apps/demo` and is packaged by `apps/cloud/build.ts`.

## Product checks

- Design every user-facing feature for the person's connected AI from the start. Include the tools, instructions and tests needed to find it, use it, review the result and follow up in chat. Exercise the flow from a fresh conversation on the right account. Keep approvals and signatures under human control. Where a host requires a handoff, document why, make the next action clear and let the user resume in chat.

- Exercise the real sender and signer flows with fictional people and a local mail sink. Check who is acting and who can see the result. A signer reviews the deal. A business records money it received. A signed change can alter the price.
- Check the rendered PDF, the frozen version and any receipts when changing agreement terms or payments. A new client should inherit only reusable field positions and signing order. An existing agreement must retain its history.
- Use the Chromium setup in `.github/workflows/test.yml`. Run `npm run typecheck`, `npm test`, `npm run build --workspace @yesdoc/cloud` and `npm run check:build`. Report skipped tests. The last command boots the compiled function with temporary settings on loopback.

## Review and release

Claude is an optional reviewer. For an invited review, supply the exact base and candidate commits, one question and reproducible checks. Ask for findings with file, line, user impact and reproduction steps. Keep integration in this workspace. Do not send code, customer files, keys or links to a reviewer without authorization.

For releases, follow [the release checks](docs/launch-checks.md). Inspect the live deployment separately from GitHub main. Record the tested revision, backend compatibility, rollback target and post-release checks here in the working conversation. Distinguish local, staged and live results.
