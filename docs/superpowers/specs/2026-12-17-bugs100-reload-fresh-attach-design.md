# Terminals: a reloaded page gets a fresh tmux attach (BUGS #100) — design

Status: approved by Karl on 2026-12-17 (R1, the approach and the calls listed with it). Small change; short design.
Bug: `BUGS.md` row 100 (Fix Now, Karl W1, 2026-12-08).

## Intent

A console page that reloads within the 2-minute grace picks its terminal back up by id (`?session=<id>`, no `from`)
and is sent the last 64 KiB of raw output as a replay (`src/devmachine/terminal-gateway.ts`, `tailFor`). When more
than that was produced since tmux attached, the replay no longer holds what tmux set up on the browser terminal
(alternate screen, bracketed paste), and tmux does not send it again: tmux believes its client is already set up.
A two-line paste then reaches a Claude session as two submissions. Karl wants a reload to leave the terminal exactly
as a freshly opened one.

## Where reloads happen

- Only the console page picks a terminal back up after a reload: the Claude-session view and the shell drawer keep
  the id in `sessionStorage` (`src/http/console-page.ts`, `wsUrl(..., { resume: ssGet(rk) })`). Both targets are
  tmux: `tmux attach-session -t '=<name>'` and the machine shell `tmux new-session -A -s 'sh-<name>' -c '<root>'`.
- The Terminals tab never picks a terminal back up after a reload; it always opens a fresh one.
- A reconnect inside one page load sends `?session=<id>&from=<n>` (`src/http/terminal-client.ts`), so the route can
  tell a reload (no `from`) from a reconnect.

## Goals

- A reload onto a live tmux terminal (`?session=<id>` names a live terminal, no `from`, the terminal was opened with
  a remote command) dials a fresh SSH session with the same machine and command, so tmux attaches a new client and
  sets the browser terminal up from scratch, then ends the old terminal. The page stores the new id through its
  existing `onReady` hook.
- The old terminal ends with a new end cause, `replaced`, so the service log tells it from a closed tab.
- The attach log line's `resume` field reads `refreshed` for this case.

## Non-goals

- No change to a reconnect with `from` (BUGS #99 behaviour stays: exactly the missed output, screen kept).
- No change for a terminal opened without a remote command (a plain login shell); no page reattaches one after a
  reload.
- No change to the page (`terminal-client.ts`, `console-page.ts`).
- Not covered: a reconnect that missed more than 64 KiB still gets the replay (Karl chose R1 over R2).

## Approaches

- **R1 (chosen):** a fresh tmux attach on a reload. tmux sets everything up itself; a server-only change. Costs one
  SSH dial per reload (not measured).
- **R2:** R1, plus a fresh attach on a reconnect that missed more than the 64 KiB history. Needs a page change (reset
  the screen when told the attach is fresh) for a case nobody has reported.
- **R3:** keep a record of the terminal's modes beside the scrollback and send it before the replay. Reimplements part
  of a terminal parser on the server; tmux changes bracketed paste on the browser terminal whenever the active pane
  asks (seen in the check script: the pane's `CSI ? 2004 h` turned it on in the page), so a record of attach-time
  setup alone would not do.

## Calls made with R1

- **Dial first, then end the old terminal.** If the dial fails the page shows the ordinary open error and the old
  terminal is left to its grace timer; there is no fallback to the replay.
- **The checks of a new open apply.** The origin check (same machine and command) still refuses a mismatched id
  before any dial; the new dial goes through `resolveConnectableMachine`, so a machine disabled since the first open
  is refused.
- **Audit rows:** a machine-shell reload is a real new dial and writes the shell-open audit rows (`attempted`,
  `opened_shell`) that a reattach does not.
- **A browser that left during the dial** is handled as today (BUGS #49): the new terminal is ended; the old one
  stays in its grace.
- **A duplicated browser tab** (sessionStorage is copied) is a reload too: the original tab's terminal ends and that
  tab shows it ended, as a replaced client is told today.

## Left to the builder

- Whether the decision lives in the route or in a gateway helper the headless-Chrome check can import.
- Test names and structure; the check script follows `bugs99-reconnect.mjs` (real xterm in headless Chrome, a local
  tmux through `pty.spawn`, more than 64 KiB of output, a reload, then a two-line paste must arrive bracketed and the
  page must be in the alternate buffer).
