# Security Audit: pull request #2 — the second review's fixes and the dependency audit (BUGS #101)

Pull request #2 carries identity slice 1 (Feature 17; audit
`docs/security-audits/identity-slice-1-projects-security-audit.md`). Its second review, by a fresh adversarial
reviewer on the pushed branch at `c4b65f4` (2026-12-22), returned MAJOR_CONCERNS: two Important and five Minor
findings. This file covers the one fix commit that answers them. The findings table itself is in the slice-1 audit,
section "Round 2"; this file holds what is specific to the fix commit.

Base commit `c4b65f4`. Changed under `services/control-plane/`: `package-lock.json`; `src/console/project-card.ts`,
`src/console/project-command.ts`, `src/console/project-directory.ts`; tests `dependency-floors`, `console-project-card`,
`console-project-command.exec`, `console-project-directory`, `console-routes`. Documents: `BUGS.md` (#101),
`CHANGELOG.md`, `FEATURES.md`, `docs/api and interfaces/console-projects.md`, the slice-1 audit.

## Headline

**Verdict: ready for the scoped review.** Every finding of the second review that was fixed has a test that failed
first, except the two pins of R2-6, which pass on the code as it was (the behaviour was right; the test was missing).
One finding is a residual (R-K). The staged commit was then reviewed before it was made (round 3, below:
MINOR_CONCERNS). A final review runs on the pull request before the merge; its verdict is recorded on the pull
request, not here.

## BUGS #101 — the dependency audit

| Package | Was | Now | Advisory | Where it is used |
|---|---|---|---|---|
| `parse5` | 8.0.1 | 8.1.1 | GHSA-wp8c-jm64-5g84 (high): denial of service through incorrect low-surrogate pairing | development only, under `jsdom` (the page tests) |
| `entities` | 8.0.0 | 9.0.0 | none; it is the dependency of the fixed `parse5` | as `parse5` |
| `semver` | 7.8.4 | 7.8.6 | GHSA-rfgr-cjwv-66j6 (moderate): ReDoS in range parsing | under `fastify`, the installer of `better-sqlite3`, development tools |
| `hono` | 4.13.19 | 4.13.28 | GHSA-fchq-xxfc-3c5m (low): the AWS Lambda adapters trust the `Host` header | under `@modelcontextprotocol/sdk` |

- Not caused by a change of ours: the lockfile was the same on `main` at `020f034`, whose CI run of 2026-12-19
  passed. `npm audit` learned of the advisories afterwards.
- The fix is a plain `npm audit fix` in `services/control-plane`: 4 packages changed, the lockfile only (13 lines
  added, 13 removed); `package.json` is unchanged.
- `services/obsidian-mcp` reports `hono` and `semver` in the same ranges (low and moderate). Its audit passes at CI's
  high threshold; it is not changed in this commit.
- Reach was assessed from the advisory titles only and is not verified.

## The review fixes, as security changes

- **R2-2 (TM-030).** `Projects.md` no longer carries any part of an old-root folder's path that is not a listable
  name (letters, digits, space, `.`, `_`, `-`; 64 characters at most, starting with a letter or digit). A folder
  that fails is counted in one line.
- **R2-3 (TM-030).** The purpose line also refuses the default-ignorable code points and the braille blank.
- **R2-4.** A link named `Projects.md` is tested before anything follows it, so a link to a folder is left alone and
  reported like any other link of that name.
- **R2-6.** Two tests pin that Adopt's card-restore branch cannot be reached for another owner's record or for the
  same path on another machine.

## Verification (Mac checkout, `services/control-plane`)

- Failing first: `Tests 11 failed | 370 passed (381)` over the five touched test files — the three lockfile rows, six
  purpose cases, the old-root case and the link-to-folder case.
- After the fixes: `Test Files 86 passed | 1 skipped (87)`, `Tests 2168 passed | 5 skipped | 1 todo (2174)`, exit 0;
  `npm run lint` exit 0; `npm run build` exit 0.
- `npm audit --audit-level=high`: exit 0, `found 0 vulnerabilities`. The installed copies under `node_modules` are
  the new versions (the suite ran against them; see BUGS #92 for why that is checked).
- `semgrep scan --config auto` on the three changed source files: exit 0, no finding. `gitleaks dir src`: `no leaks
  found`.
- Not run: `npm audit` on Linux (CI does that on the push); the dialog in a browser; real SSH.

## Round 3 — review of this commit while it was staged (2026-12-23)

Karl's order since 2026-12-23: review and iterate on the staged change until clean, then the commit, the push, a
final review on the pull request, the merge. A third fresh reviewer (`pr-adversary`, Fable, max effort, read-only,
its own clone with the staged patch applied) returned **MINOR_CONCERNS**: no Critical or Important finding, five
Minor. It could not get text of its choosing into `Projects.md` through an old-root folder, a new-layout name or the
purpose line; the write script refused and replaced what it should in 16 cases; the lockfile holds only the four
packages, with integrity values that match the registry.

| Finding | What it is | What was done |
|---|---|---|
| R3-1 | A purpose line with a coloured emoji is refused too (most carry the variation selector U+FE0F), and nothing says why. | Kept: variation selectors can carry hidden text. Said in `FEATURES.md`, the interface document and the user guide. |
| R3-2 | No test covered the count line's own heading (when no old-root folder is written). | A renderer test, failing under the reviewer's mutation. |
| R3-3 | If the 48 KiB cut falls before the count line, the closing "… and N more" counts that line as one entry. | Residual R-N. |
| R3-4 | The BUGS #101 row had 5 cells in a 9-column table. | Split into the nine cells. |
| R3-5 | The Bible's TM-030 row and the ADR-0012 follow-up did not reflect R2-2 and R2-3; this file did not name round 3. | Corrected. |

After the round-3 changes, on the Mac checkout: `Test Files 86 passed | 1 skipped (87)`, `Tests 2169 passed | 5
skipped | 1 todo (2175)`, exit 0; `npm run lint` and `npm run build` exit 0. The reviewer's fresh clone, on the staged
change before the round-3 test was added: `2166 passed | 7 skipped | 1 todo (2174)`.

## Residuals

| Id | Residual | Why it is left |
|---|---|---|
| R-K (R2-5) | Create's name check does not see a hand-made folder that the list leaves out because of its name (`_foo`, `-foo`). | Hand-made input; the fix belongs with the scan's closing record (R-E of the slice-1 audit). |
| R-L | `entities` moved a major version (8 → 9) under `parse5`. | It is reached only through `jsdom` in the page tests, which pass; nothing in the service imports it. |
| R-M | The two lower advisories in `services/obsidian-mcp` (`hono`, `semver`). | Below CI's threshold; a dependency round for that service is a separate change. |
| R-N (R3-3) | When `Projects.md` is cut at 48 KiB before the line that counts unlisted old-root folders, the closing count is too low by that line's number minus one. | Needs about 700 folders under the old root; the cap itself holds. |
