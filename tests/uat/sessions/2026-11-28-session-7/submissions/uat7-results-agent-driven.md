# Pantheon Harness — UAT Session 7 v1, agent-driven run

**Date:** 2026-12-07, 13:20 to 13:40 MST (20:20 to 20:40 UTC)
**Tester:** the pantheon-harness Claude session, at Karl's instruction (C1, 2026-12-07), driving Chrome 158 on the Mac
through the Claude in Chrome extension. Karl signed in and typed the passphrase himself (once, at 13:23).
**Build:** `4b2b114` (read from the console header).
**Page:** `tests/uat/sessions/2026-11-28-session-7/templates/test-session-7-v1.html`, scenarios 1 to 9. Scenario 10 is
Karl's own (a commit approval).

**Summary:** 9 passed (Chrome), 0 failed, 0 skipped, 1 not run (scenario 10).

## What this run does and does not show

- **Not Zen.** Nothing here says how Zen handles keys or focus. Karl verified Ctrl + semicolon in Zen on 2026-11-18.
- **Read by script.** Results are DOM reads and screenshots, cross-checked against the VM journal; no person looked
  at spacing, contrast or readability.
- **Input method.** Presses that only move around the page (machine and project tabs, "+ New session", "Create
  project", the Cards switch, the keycard form's Mint and Revoke) were script clicks. The steps a scenario is about
  used real mouse and keyboard input: card title click, Collapse, Fold all, Tab, Enter, typing into the terminal, the
  reply box, Submit, the A1 button, Dismiss, Ctrl + semicolon, Esc, the two ✕ Close presses.
- **Deviations from the page.** Scenario 5's instruction was typed, not pasted. Scenarios 6 and 8 removed the folder
  with `rmdir` (it refuses a folder that is not empty) instead of `rm -rf` (Karl D1). Scenario 9's keycard was copied
  from the page to the clipboard and read by `curl` from there, so it was never printed or stored; its lifetime was
  set to 1 day; the page's "are you sure" question on Revoke was answered by script.

## Scenarios

| # | Result | What was observed |
|---|---|---|
| 1 | PASS (Chrome) | Mac-Mini, project `pantheon` (9 cards) after a fresh load: 1 open card (the newest, "▾ Collapse", `aria-expanded=true`) and 8 one-line cards (44 px, "▸ Open", `aria-expanded=false`). Each line shows the project, a mark in words ("REPLY"; the open card "! NEEDS YOU"), the title and the age; summary text and reply box not visible. Every other Mac-Mini project also had exactly 1 open card. |
| 2 | PASS (Chrome) | A mouse click on a one-line card's title opened it ("▾ Collapse"). Collapse on the newest card made it one line. State unchanged after 20 s (poll every 5 s). "Fold all" → all 9 one line, label "Expand all"; pressed again → all 9 open, label "Fold all". After a reload only the newest was open. |
| 3 | PASS (Chrome) | From a click on the newest card's title, 11 Tab presses put the focus ring (3 px outline) on the next card's "▸ Open". Enter opened it, focus still on the control; Enter again collapsed it, focus still on the control. At a 640 px window a collapsed card was two lines (80 px): project, mark and age on the first, title on the second; mark and age fully visible; no sideways overflow. The project name was short (`pantheon`), so the probe's FAIL-1 (long names lose the mark) was not exercised. |
| 4 | PASS (Chrome) | Linux-Dev: "+ New session" listed its folders; `uat7-scratch` typed, "Create project" pressed; "Confirm it is you" opened and Karl typed the passphrase (header then "✓ elevated until 13:38"). No "claude not found"; the tab appeared and the page showed its Claude session (Claude Code v2.1.317 in `/development/Claude Projects/uat7-scratch`; no trust question was on screen). The PONG instruction was typed into the terminal. In the Cards view, a click on empty space and Ctrl + semicolon opened the drawer (opened by: key) at the bottom of the window (top 579, bottom 820 of 837 px, no page scroll), "[✓] connected to a shell on Linux-Dev", keyboard already in the shell. The copy-box command printed `Linux-Dev-1`, `1`, `claude`. Esc minimised the drawer ("▴ Restore"). The card contains PONG and is open. Linux-Dev's own stop hook made that session add a summary after the word PONG. Journal: `console.step_up elevate` and `console.session_create created_project` at 20:23:34Z. |
| 5 | PASS (Chrome) | Reply box began "Reply with exactly three lines", counter "150 / 4096 bytes". Submit pressed once: "✓ sent — waiting for the session, 13:25", no passphrase dialog. Within 33 s a new card: "! NEEDS YOU", buttons A1 and A2, Dismiss; full text "A1 – keep. / A2 – change. / TL;DR: waiting on you to choose A1 or A2." Pressing A1 put `A1` in the box, counter "2 / 4096 bytes"; 20 s later still 2 cards. Text deleted, Dismiss pressed: "✓ dismissed", mark "REPLY", meta "dismissed"; the tab title count fell from (11) to (10) within 10 s. After a minute and a reload: the question card (newest) open, the PONG card one line. Journal: exactly one `console.submit` (150 bytes, `sent`, 20:25:15Z) and one `console.card_dismissed` (20:26:40Z); no second submit, so A1 was not sent. |
| 6 | PASS (Chrome) | No "✕ Close" beside the running `uat7-scratch` tab. In the drawer: `tmux kill-session -t uat7-scratch && echo KILLED` printed KILLED; `rmdir "/development/Claude Projects/uat7-scratch" && echo DELETED` printed DELETED (13:35). Within 10 s the tab read "○ ENDED" and a button "✕ Close" (accessible name "Close uat7-scratch on Linux-Dev") stood directly beside it. Both cards (question and PONG) were listed, each one line with "▸ Open". |
| 7 | PASS (Chrome) | A second tab showed `uat7-scratch` selected with its 2 cards. In the first tab "✕ Close" was pressed with the mouse at 13:36:20; no passphrase dialog; the control read "✕ Closing…" at the instant of the press. 20 s later the tab and its control were gone in the first tab, "◎ All projects" selected, and the second tab had lost the project without a reload and fallen back to "◎ All projects". The other five project tabs were unchanged in both. Not captured: the state within the first second after the answer. Journal: `console.project_closed`, `uat7-scratch`, `sessions:1`, 20:36:20Z. |
| 8 | PASS (Chrome) | "Create project" with `uat7-scratch` at 13:37:05 (still elevated, no dialog): tab back within 4 s. Its Cards view: "no cards for this selection yet" (no PONG card, no question card). Drawer: KILLED, DELETED, `1`; `tmux ls` listed only `Android` and `sh-Linux-Dev`. "✕ Close" appeared within 10 s. A click on the tab, one Tab press: focus ring on "✕ Close". Enter at 13:38:12: 2 s later the tab and control were gone, "◎ All projects" selected and holding the keyboard (2 px outline); still so 12 s later. Journal: second `console.project_closed` at 20:38:12Z. |
| 9 | PASS (Chrome and curl) | Card `uat-card-7`, scope `approvals:read` only, minted at 20:39:02Z (no passphrase asked). First `curl`: `{"approvals":[],"truncated":false} HTTP 200`. Revoke: row read "Revoked", "1 uses / 0 denied". Second `curl`: `{"error":"keycard_revoked"} HTTP 403`. Variable unset and clipboard emptied. Journal: `keycard.minted`, `keycard.revoked`, `keycard.denied` (`reason: keycard_revoked`), 0 occurrences of `pk1_`. The keycard table itself was not queried; the Configuration page row stood in for it. |
| 10 | not run | Karl's own action: a commit approval answered from the console card. |

Journal since 20:15Z: 0 `http.internal_error` lines.

## Observations outside the scenarios

- **Stray characters in the shell drawer.** When the drawer was opened a second time with Ctrl + semicolon and a
  command was typed at once, the shell received `0c` in front of it: `0cclear: command not found` (13:28). The
  commands after the first `;` ran normally. Not seen on the first open, and not seen on later opens where Enter
  was pressed on an empty line first. Cause not investigated; `0c` looks like the tail of a terminal's answer to a
  device query. A stray prefix makes the first command of a line fail.
- **Esc and focus.** After Esc minimised the drawer, the keyboard was on the "▴ Restore" button.
- **The test page names the project "◆ Pantheon"; the console shows it as "· pantheon"** (no glyph is set up for it).
- **Layout moves under the pointer.** The machine tabs change width as their counts change, so "+ New session" moved
  about 115 px between two reads a few seconds apart.
- **Left behind on purpose:** the revoked card row `uat-card-7`; the closed `uat7-scratch` sessions and their two
  cards in the database (kept to retention); the `sh-Linux-Dev` tmux session, which the drawer uses.
