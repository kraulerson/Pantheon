# UAT-7 adversarial probe: Close an ended project's tab, and collapsed cards

## 1. Result

**3 FAILs: 1 SEV-3 and 2 SEV-4; no SEV-1 or SEV-2.** The close route held on every probe: no request got past sign-in, the cross-site rule, the JSON-only rule or the name and key checks; no row was marked and no log line written by any refusal; 30 real answers of 200 produced exactly 30 `console.project_closed` lines; nothing I sent was reflected in an error body or a log line. The three FAILs are all on the page.

- **FAIL-1 (SEV-3):** a collapsed card's line loses its mark ("! NEEDS YOU", "REPLY") when the project name is long and the window is not wide. At 1024 px a 48-character name leaves "! NEED"; at 800 px a 32-character name leaves nothing. This contradicts the collapse audit's "all marks, projects and ages visible".
- **FAIL-2 (SEV-4):** with the keyboard on a commit approval's screen text, every redraw drops the keyboard to the top of the page, and the card can collapse under it. Run with a synthetic screen answer.
- **FAIL-3 (SEV-4):** closing the last project of a machine that is no longer registered leaves the page scoped to a machine that has no tab: nothing pressed, empty list.

Nine NOTEs follow in section 4. Budget: 67 table rows (one question each; about 100 curl requests and 10 headless Chrome runs) between 10:58 and 11:23 MST. I counted a probe as one table row, as the session 6 table did, and stopped when the count passed 60; the time budget was not reached.

## 2. Setup actually used

- **Tree:** HEAD `e69f399bd266f83c3da30d2e681375907fbb3764`. `dist/server.js` was built at 10:57 MST by the other job; no file under `src/` was newer and there were 94 `.js` files for 94 `.ts` files, so I used it and built nothing. Build header: `x-pantheon-build: 20261128175749`.
- **Server:** run from `services/control-plane` (D below is `<session scratchpad>/uat7-probe`):

```
env -i PATH="$PATH" HOME="$D/home" \
  ADMIN_API_TOKEN="$(cat "$D/admin-token")" \
  PANTHEON_OPERATOR_PASSWORD="$(cat "$D/operator-pass")" \
  PANTHEON_DB="$D/probe.db" PANTHEON_KEY_DIR="$D/keys" \
  PANTHEON_CONSOLE_SETTINGS="$D/console-settings.json" \
  PORT=18097 HOST=127.0.0.1 node dist/server.js
```

- Settings file: `{"pollSeconds": 2}`. Key directory empty. `BRIDGE_MCP_URL` and `BRIDGE_MCP_TOKEN` unset. Node v25.9.0.
- **Machines:** `probe-m1` and `probe-m2` registered through `POST /api/dev-machines` (127.0.0.1, port 1, user `probe`), then `provisioned=1` in the scratch database. Both stayed `unreachable` with `CustodyError` (2 log lines); the log has no `ssh.pool_connected` line, so nothing was dialled. A third name, `gone-box`, existed only as session rows.
- **Seeded straight into the scratch database** (better-sqlite3 from the service's `node_modules`), three sets:
  - routes: projects `proj-ended` (2 ended sessions, 4 cards, one flagged), `proj-mixed` (1 ended, 1 live), `proj-live` (live, 5 cards two days old), `same-key` on both machines, `my folder@probe-m1`, a 512- and a 513-character key, `big-ended` (250 new cards);
  - page: `alpha` (1 live session, 4 cards), `beta` (2 live sessions), `gamma` (commit approval needing the operator), `done1`, `done2` on both machines, a hostile key `<img src=x onerror=alert(1)>@probe-m1`, `half` (1 ended, 1 live), a 42-character key with a card needing the operator;
  - widths: eight live projects whose names show 8 to 61 characters, each with one card needing the operator.
- **Standing in for the poller** (it cannot poll without a key): the real built `SqliteConsoleStore` from `dist/console/store.js`, opened on the same database from a second process, calling `upsertSession` with `endedAt: null` and `markEnded`.
- **Browser:** installed Chrome 158.0.8127.38, headless, through playwright-core 1.65.1 (`channel: "chrome"`), signed in with the scratch session cookie. Every request to a host other than 127.0.0.1 was blocked in the browser (0 were attempted) and the resolver was mapped to not-found for everything else. jsdom was not used.
- **Synthetic answers:** two page rows (P14, P27) fulfilled one route's answer inside the browser; they are marked.

## 3. Probe table

Route: `POST /console/api/machines/:name/close-project` unless the row says otherwise. "No C-C" means the answer carried no `Cache-Control` header.

| # | Route or control | Input | Expected | Actual | Verdict |
|---|---|---|---|---|---|
| R1 | close-project | no credential | 401 | 401 `{"error":"unauthenticated"}`, no C-C | PASS (N1) |
| R2 | close-project | admin bearer only, unknown key | bearer accepted | 404 `{"error":"no such project"}`, `no-store` | PASS |
| R3 | close-project | a bearer that is not the admin token; the same with a valid cookie | 403 | 403 `{"error":"invalid_token"}` both, no C-C | PASS |
| R4 | close-project | cookie with `Sec-Fetch-Site: cross-site`; `same-site`; admin bearer with `cross-site` | 403 | 403 `{"error":"cross_origin_rejected"}` all three, no C-C | PASS |
| R5 | close-project | cookie with `Sec-Fetch-Site: same-origin`, unknown key | reaches the route | 404 `no such project` | PASS |
| R6 | close-project | form body; `text/plain`; no body, no type | 415 | 415 `{"error":"unsupported_media_type"}`, `no-store`, all three | PASS |
| R7 | close-project | `multipart/form-data`; `application/vnd.api+json` | 415 | 415 `unsupported_media_type` both, no C-C | PASS (N1) |
| R8 | close-project | JSON type, no body; cut-off JSON `{"projectKey":` | 400 | 400 `{"error":"bad_request"}` both, no C-C | PASS (N1) |
| R9 | close-project | `application/json; charset=utf-8`; `Application/JSON` | accepted | 404 `no such project` both | PASS |
| R10 | HEAD, GET, PUT, DELETE on the route | cookie | 404 | 404 four times (`{"error":"not_found"}`, `no-store`) | PASS |
| R11 | OPTIONS on the route | cross-origin preflight headers, no credential | no CORS grant | 401 `unauthenticated`, no `Access-Control-*` header | PASS |
| R12 | close-project | `{}`; key `""`, `5`, `null`, an array, an object, `true`; body a top-level array, string, `null` | 400 | 400 `{"error":"unexpected project key"}` ten times, `no-store` | PASS |
| R13 | close-project | `{"__proto__":{…}}`; `{"constructor":{"prototype":{…}}}` | 400 | 400 `bad_request` both | PASS |
| R14 | close-project | 1.2 MB body | 413 | 413 `{"error":"payload_too_large"}`, no C-C | PASS |
| R15 | close-project | a stored key of 513 characters; 257 astral characters (514 units) | 400 | 400 `unexpected project key` both | PASS (N3) |
| R16 | close-project | key holding LF; TAB; NUL; DEL | 400 | 400 `unexpected project key` four times | PASS |
| R17 | close-project | key holding U+0085; U+2028 | 400 if "one line" is meant broadly | 404 `no such project` both | NOTE N2 |
| R18 | close-project | key holding U+202E; 256 astral characters (512 units); unknown key | 404 | 404 `no such project` three times | PASS |
| R19 | close-project | key with a lone surrogate `\ud800` | 400 | 400 `unexpected project key` | PASS |
| R20 | close-project | machine `nope`; `PROBE-M1`, both with a real key | 404 | 404 `no such project` both | PASS |
| R21 | close-project | machine `probe-m1%0a`; `.probe-m1`; `probe-m1%2f..%2fprobe-m2`; 65 characters; `%3Cimg%20src=x%3E…` | 400 | 400 `{"error":"unexpected machine name"}` five times | PASS |
| R22 | close-project | machine of 308 characters | fixed body | 400 `bad_request`, no C-C | PASS |
| R23 | close-project | trailing slash; `CLOSE-PROJECT` | 404 | 404 `not_found` both | PASS |
| R24 | close-project | key in the query string, body `{}` | 400 | 400 `unexpected project key` | PASS |
| R25 | after R1 to R24 | n/a | nothing marked, logged or reflected | 0 rows with `closed_at`; 0 `console.project_closed` lines; my marker text 0 times in the log | PASS |
| R26 | close-project | `proj-mixed` (1 ended, 1 live) | 409, nothing marked | 409 `{"error":"a session in this project is still running"}`, `no-store`; both rows unchanged; 0 lines | PASS |
| R27 | close-project | `proj-ended` (2 ended) | 200, 2 | 200 `{"closed":2}`, `no-store`; 1 line with `machine`, `projectKey`, `"sessions":2`, `correlationId` | PASS |
| R28 | close-project | the same again | 200, 0 | 200 `{"closed":0}`; 2 lines in all | PASS |
| R29 | GET /console/api/state | after R27 | no closed session or card | sessions 11 to 9; the project's cards gone, its flagged card too (flagged 1 to 0) | PASS |
| R30 | close-project | `same-key` on probe-m1 | probe-m2 untouched | 200 `{"closed":1}`; probe-m2's row not closed, still in the state with its card | PASS |
| R31 | close-project | `my folder@probe-m1`; a 512-character key | 200 | 200 `{"closed":1}` both | PASS |
| R32 | close-project, then state | `big-ended` (250 newest cards) | hidden cards do not use the card limit | before: 201 cards, 199 of them big-ended, 0 of proj-live's 5; after `{"closed":1}`: 8 cards, 5 of proj-live's 5 | PASS |
| R33 | close-project twice | `proj-mixed`: close, live session ended (`markEnded`), close | 409, then 200 with 2 | 409; then 200 `{"closed":2}` | PASS |
| R34 | store, state, close-project | closed session seen alive again (same id), close, ended again, close | back with its cards; 409 while live; listed when ended; 200 with 1 | `closed_at` cleared; listed with its 2 cards while the project's other closed session stays out; 409; listed as ended; 200 `{"closed":1}` | PASS |
| R35 | POST /console/api/cards/:id/dismiss | flagged card of a closed session | design leaves it open | 200 `{"dismissedAt":"2026-11-28T18:08:30.518Z"}`; `needs_you` 1 to 0; one `console.card_dismissed` line; card still out of the state | NOTE N7 |
| R36 | GET expand; GET pane; POST submit (inside a step-up window) | card of a closed session | nothing typed anywhere | 502 `{"state":"unreachable","message":"probe-m1 unreachable — could not run the expand over SSH"}`; 409 `{"error":"not_commit_approval"}`; 409 `{"error":"not_reachable"}` | PASS (N7) |
| R37 | close-project | stored key shaped like a secret (`sk-ant-ZZFAKE…@probe-m1`) | masked in the log | 200 `{"closed":1}`; line has `"projectKey":"[masked]@probe-m1"`; `ZZFAKE` 0 times in the log | PASS |
| R38 | close-project, 12 at once | project with 3 ended sessions | marked once; a line per 200 | twelve 200s: one `{"closed":3}`, eleven `{"closed":0}`; 12 lines | PASS |
| R39 | whole run | n/a | a line per 200, none otherwise | 30 real 200s, 30 `console.project_closed` lines; 0 error-level lines; passphrase and admin token 0 times in the log | PASS |
| P1 | page load | 15 cards, 9 projects | newest card of each running project open, the rest one line | 5 open (each running project's newest), 10 lines of 44 px; lines read "▸ Open" with `aria-expanded=false`, open cards "▾ Collapse" with `true`; the only Tab stop inside a line is its control | PASS |
| P2 | Fold all / Expand all | two clicks, then reload | names the next action; nothing stored | 0 of 15 open, label "Expand all"; 15 of 15, label "Fold all"; 0 `console.fold.*` keys in localStorage; after reload the same 5 open | PASS |
| P3 | collapsed line at 1728, 1440, 1280, 1024, 800, 600, 390 px | names showing 8 to 61 characters, after Fold all | mark in words on every line | full at 1280 and wider; cut or gone below that (table in FAIL-1); no sideways overflow | FAIL-1 |
| P4 | collapsed line, nothing pressed | 48-character project, two live sessions, the older session's card needs the operator | mark in words | a line by default; mark 100 of 100 px at 1440, 53 at 1024, 0 at 800 | FAIL-1 |
| P5 | Fold all, then polls | gamma's commit approval | kept as left; back when it starts to need the operator | line "! COMMIT APPROVAL"; still a line after a changed poll; flag cleared then raised: open | PASS |
| P6 | Fold all, then a card starts to need the operator | alpha's newest; beta's older-session card | opens; beta's stays a line (residual 7) | alpha's open with "! NEEDS YOU"; beta's a line with "! NEEDS YOU", 4th of 15 | PASS |
| P7 | Fold all, then the ask changes kind | card already needing the operator: reply question to commit approval | n/a | stays a line; mark now "! COMMIT APPROVAL" | NOTE N4 |
| P8 | Collapse and Open by hand, then a changed poll | alpha's newest collapsed, oldest opened | choices kept | both kept | PASS |
| P9 | unsent text | "draft text" in alpha's newest; a newer card arrives | stays open; text and keyboard kept | open, box still "draft text", keyboard still in the box; a line once emptied and left | PASS |
| P10 | keyboard inside a card | keyboard on "▸ full text"; a newer card arrives | stays open, keyboard kept | open, keyboard on the same control; a line after the keyboard left | PASS |
| P11 | keyboard on a line's own control | changed poll; Enter; Enter | no pop-open; toggles; keyboard kept | still a line; Enter opens ("▾ Collapse"); Enter collapses; keyboard on the control throughout | PASS |
| P12 | option waiting on the passphrase dialog | click the option, a newer card arrives, Esc | held open; reason in words | open with the dialog up and the keyboard in it; after Esc "⚠ step-up cancelled — nothing was sent", keyboard back on the option; still open on a changed poll inside the minute | PASS |
| P13 | text selection on a line (all cards inside the window) | drag across a title; click beside the words; click on the selected words | a drag does not open | drag: still a line, "alpha tw" selected; click beside: opens; click on the selected words: nothing, second click opens; with text selected in another card one click opens | PASS (N8) |
| P14 | keyboard on a commit approval's screen text (synthetic `/pane` answer) | changed poll; then approval answered elsewhere and a newer card | keyboard kept; not collapsed under it | keyboard on `BODY` after the poll; then the card is a line and the keyboard on `BODY` | FAIL-2 |
| P15 | tab row | 9 projects | Close only where every session ended; a button beside the tab; named | controls on done1, done2 (both machines) and the hostile key only; each a `BUTTON` child of the row; names "Close done1 on probe-m1" … "Close <img src=x onerror=alert(1)>@probe-m1 on probe-m1"; 0 injected elements | PASS |
| P16 | keyboard in the tab row | Tab 13 times; ArrowRight 11 times | Tab reaches each control after its tab; arrows visit tabs only | exactly that; arrows wrap after the 9 tabs | PASS |
| P17 | Close by keyboard | keyboard on done1's Close, changed poll, Enter | keyboard survives; one POST; tab gone; keyboard to All projects | all four; body `{"projectKey":"done1"}`; tab and card still gone a poll later | PASS |
| P18 | Close of the selected project, by mouse | done2 on probe-m1 | selection and keyboard to All projects | summary "probe-m1 · done2 … 1 card shown" to "probe-m1 · 6 projects … 12 cards shown"; keyboard on "All projects" | PASS |
| P19 | close in flight | request held; Enter and Space again; changed poll; release | "✕ Closing…", `aria-disabled`, one POST, keyboard kept | exactly that; hostile key sent intact; 0 dialogs; after release tab gone, keyboard on "All projects" | PASS |
| P20 | no answer | request aborted | tab stays; reason in words | "✕ not closed — no answer from the harness" (`role=alert`) beside the control; keyboard kept; one message after a changed poll | PASS |
| P21 | 409 on the page | session made live while polls were held | tab stays; reason in words | 409; "✕ not closed — a session in this project is still running"; next poll: control and message gone, keyboard on `BODY` | PASS (N5) |
| P22 | closed in another browser | keyboard on the control; on the selected tab | tab leaves; selection to All projects | tab gone within a poll; "All projects" pressed; keyboard on `BODY` both times | PASS (N5) |
| P23 | a 529-character key on the page | seeded row | n/a | control shown; 400 `unexpected project key`; "✕ not closed — unexpected project key"; tab stays | NOTE N3 |
| P24 | keys `__proto__`, `constructor`, `toString` | Close each | ordinary keys | 200 `{"closed":1}` three times; 0 page errors | PASS |
| P25 | last project of a machine not in the registry | machine tab selected, Close | a valid selection remains | machine tab gone; no machine tab pressed; "gone-box · 0 projects: no sessions · 0 cards shown"; same a poll later | FAIL-3 |
| P26 | tab row at 900, 600, 390 px with a failure message | n/a | no sideways scroll; controls inside the window | overflow 0 px; 4 controls inside (78 by 30 px); message inside | PASS |
| P27 | odd answers (synthetic) | 500 with a 5000-character error holding markup; 502 HTML; 200 with body `null` | text only, capped; reason in words | 136-character message (120 of the error plus "…"), 0 injected elements; "✕ not closed — HTTP 502"; the 200 taken as closed | PASS; NOTE N6 |
| P28 | signed out | cookie cleared, Close | refusal in words | 401; "✕ not closed — unauthenticated"; tab stays; poll line "✕ signed out — reload to sign in" | PASS (N9) |

## 4. FAILs and NOTEs

### FAIL-1 (SEV-3): a collapsed line loses its mark in words when the project name is long

**Steps**
1. Have a project with a long name and a card that needs the operator, shown as one line. Either press "Fold all", or do nothing: with two live sessions in the project, the older session's card is a line by default (ruling A1, residual 7).
2. Make the window 1024 px wide (or 800, 600, 390).
3. Read the line.

**Observed.** Visible pixels of the 100 px mark "! NEEDS YOU", by window width and shown name length (the 61 column is a 69-character key shown as 60 characters plus "…"):

| Window (line width) | 8 | 16 | 24 | 32 | 40 | 48 | 56 | 61 |
|---|---|---|---|---|---|---|---|---|
| 1728, 1440, 1280 px | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 |
| 1024 px (770) | 100 | 100 | 100 | 100 | 100 | 53 | 1 | 0 |
| 800 px (546) | 100 | 94 | 45 | 0 | 0 | 0 | 0 | 0 |
| 600 px (586, two-line layout) | 100 | 100 | 100 | 100 | 100 | 48 | 0 | 0 |
| 390 px (376, two-line layout) | 100 | 96 | 30 | 0 | 0 | 0 | 0 | 0 |

- The age goes first: at 1024 px it is cut from 32 characters (41 of 78 px) and gone from 40.
- With nothing pressed (P4): `width 1024, freshly loaded, nothing pressed: position 6 of 9: line | needs you, key of 48 characters | mark="! NEEDS YOU" MARK-NOT-FULLY-VISIBLE | ▸ Open | mark visible: 53 of 100 px`, and `0 of 100 px` at 800.
- The 1024 px picture shows the line as "pantheon-harness-worktree-console-cards-collapse ! NEED  needs you, key of …  ▸ Open".
- Lines that do not need the operator lose "REPLY" the same way.

**Cause (read in code).** `services/control-plane/src/http/console-page.ts` lines 150 to 162: the line's head is `flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden`, with the mark and age after the project name; the title is `flex: 1 1 12em; min-width: 8em`. The head shrinks before the title reaches its floor, and what is cut is the head's tail.

**Why it matters.** The collapse audit rests its one safety-flavoured property on the words staying: "keeps its "! …" mark as text and its coloured edge", and finding 1 records "all marks, projects and ages visible" at 1024 px. With the words cut, a line that needs the operator differs from the others by its orange edge and its place in the list only. A `<folder>@<machine>` key reaches 30 to 45 characters easily; half a laptop screen is about 800 px. Still in words: the project's tab (when the session state says so) and the page title count. Workaround: widen the window or open the line.

**Already covered?** No. BUGS.md has no row. Audit finding 1 was the title losing its width, and its fix is what lets the head shrink.

**Evidence:** `<session scratchpad>/uat7-probe/shots/f2b-lines-1024.png` and `<session scratchpad>/uat7-probe/shots/p2-default-line-1024.png`.

### FAIL-2 (SEV-4): the keyboard on a commit approval's screen text is dropped at every redraw, and the card can collapse under it

**Steps** (the answer of `GET /console/api/cards/:id/pane` was synthetic, 40 lines, fulfilled in the browser; the real route needs SSH)
1. On a commit approval card that needs the operator press "Show the session's screen".
2. Move the keyboard to the screen text (it is a Tab stop).
3. Let any card anywhere change and wait one poll.
4. Put the keyboard back on the screen text; have the approval answered elsewhere (flag cleared) and a newer card of the project arrive; wait one poll.

**Observed**
- `keyboard moved to the screen text: PRE[the screen view] | data-focus-key on it: null`
- Step 3: `g2 OPEN mark="! COMMIT APPROVAL" | keyboard on: BODY`
- Step 4: `g2 line mark="REPLY" | keyboard on: BODY`

**Cause (read in code).** The text is `<pre data-pane-text tabindex="0">` (console-page.ts line 894) with no `data-focus-key`. A redraw rebuilds every card and puts the keyboard back by that key only (`restoreFocus`, line 1794); "the keyboard is inside it" is worked out from the same key (`cardIdOfKey`, lines 1030 to 1035).

**Why it matters.** It contradicts "a card is never collapsed while in use (… keyboard inside it)" for this one element. A keyboard user reading the staged change is sent back to the top of the page each time any session produces anything. The focus loss is as old as the screen view (F2 Task 12); the collapse is new with the collapse feature.

**Already covered?** No. The collapse audit lists the reply box and links as checked, not the screen text.

### FAIL-3 (SEV-4): closing the last project of a machine that is no longer registered strands the page

**Steps**
1. Have session rows for a machine name that is not in the registry (I seeded `gone-box` with one ended session in project `scratch` and one card; a machine removed after its sessions ended gives the same state).
2. Click the `gone-box` machine tab. (Clicking the project's tab from "All machines" also scopes the page to that machine; P18 showed that for probe-m1.)
3. Press the project's "✕ Close".

**Observed**
- `close answered 200 {"closed":1}`
- `at once: machine tabs: *  probe-m1  probe-m2 | gone-box · 0 projects: no sessions · 0 cards shown | keyboard on: project:*` (no machine tab is pressed, "All machines" included)
- One poll later the same, with the project row reading "All projects on gone-box … no Claude sessions found on gone-box" and the list "no cards for this selection yet".

**Cause (read in code).** `dropMissingSelection` (line 541) resets the selected project only; the selected machine keeps a name the view no longer has.

**Why it matters.** Clearing leftover tabs is what the control was built for. After the last one the console looks empty with nothing marked as selected. One click on "All machines" recovers.

**Already covered?** No. Close-audit residual 5 is about such a machine's sessions never ending, a different case.

### NOTEs

- **N1. Some answers on the route carry no `Cache-Control: no-store`.** Without it: 401 `unauthenticated`, 403 `invalid_token`, 403 `cross_origin_rejected`, 400 `bad_request` (empty or cut-off JSON, `__proto__`, a 308-character name), 413, and 415 for `multipart/form-data` and `application/vnd.api+json`. With it: 200, 404, 409, the route's own 400s, and 415 for form, text and no body. Those answers are written before the route's handler runs (`services/control-plane/src/http/app.ts` lines 333 to 391 and 404 to 431). None of those statuses is stored by a cache by default, and all answer a POST, so I found no effect. The audit's guard table lists the answers, not their headers. Whether Dismiss does the same: read in code, not run.
- **N2. "One line" refuses C0 controls and DEL only.** U+0085 and U+2028 reach the store and answer 404; U+2029 by the same pattern (read in code, not run). `PROJECT_KEY_CONTROL_RE` is `/[\u0000-\u001f\u007f]/` (`services/control-plane/src/http/routes/console.ts` line 192). No stored key can hold them, because the poller's `oneLine` replaces whitespace and U+007F to U+009F, so today nothing can match.
- **N3. A tab can exist that the route will never close.** The design says the 512 bound is "above anything the poller can store, so every tab shown can be closed". Run: the built `projectKeyFor` returns a 609-character key for a 600-character folder name; a 529-character key in the database gets a tab and a Close control whose answer is always `400 {"error":"unexpected project key"}` (P23). Read in code, not run: the probe parser clips `cwd` at 2048 characters (`services/control-plane/src/console/probe.ts` line 135), not at a 255-byte folder name, and the table has no length check. A real folder cannot be that long, so this needs a hand-made or damaged session file on the machine. Undo is by SQL only.
- **N4. A hand-folded card that already needs the operator stays folded when its ask changes kind** (reply question to commit approval). The re-open rule looks at "starts to need the operator" only (console-page.ts line 748). The line's words do change and it stays pinned. No claim is contradicted.
- **N5. The keyboard falls to `<body>` when the tab or control under it leaves through a poll**: closed in another browser (control, and the selected tab), or the project live again after a 409. The page's own close moves the keyboard to "All projects"; the poll path moves the selection but not the keyboard. The audit claims the move for the page's own close only.
- **N6. The page takes any HTTP 200 as "closed", whatever the body** (synthetic `200` with body `null`). The tab was hidden and still hidden a poll later while the server row was not closed: `done2@m1 tab there: false`, `{"closed":0}`. The real route never answers 200 without marking. A sign-in page answered with 200 by something in front of the harness would do it; then the tab is hidden on that page until reload. Related to close-audit residual 3, different trigger.
- **N7. Card routes still act on a closed session's cards.** Dismiss: 200, sets `dismissed_at`, clears `needs_you` on a reply question, writes a log line. Expand: tries the machine (502 here). Submit: 409 `not_reachable`. Pane: 409. The design left this to the builder ("the default is none"). Consequence: a card dismissed while hidden comes back dismissed if its session is resumed. Only a scripted caller or a page one poll behind can reach it.
- **N8. A click on the selected words of a collapsed line does nothing; the second click opens it.** Side effect of the "selecting text does not open" fix. Polish.
- **N9. A signed-out close reads "✕ not closed — unauthenticated"**; Submit's wording for the same state is "signed out — reload to sign in". Words are present; they differ.

Two observations with no finding: the log line carries the stored key as stored (the hostile key appears once, JSON-escaped, on its 200 only), and each repeat close writes its own line (11 of 30 lines have `"sessions":0`).

## 5. Not reached / unverified

- A real keycard bearer: I used a bearer that is not the admin token; no keycard was minted.
- The real poller writing a resume or an end, and a real `claude --resume`: stood in for by the built store class from a second process.
- The live host, Zen, Firefox, Safari, a screen reader. Chrome only.
- The outcome line's one-minute hold running out; a send in flight; a dismiss in flight; a commit approval "under way" with a real screen read.
- A pending tab never getting a Close control (needs New session, which needs SSH).
- The Claude-session view after a close (BUGS #91): not re-run. BUGS #87 and #90: not touched.
- Close-audit residuals 3 and 4; the migration of a database without `closed_at`; a restart between a close and a state read.
- Capitalised `Sec-Fetch-Site` (session 6 N1, close-audit residual 6): known, not re-run.
- N3's parser bound and N2's U+2029: read in code, not run.
- Two of my own first results were wrong and are not in the table: clicks sent to cards below a 900 px window hit nothing, which read as "a click on a line is ignored while text is selected". Re-run in a 3400 px window (P13), that is not so.
- dev-memory (Qdrant) was neither read nor written: this run was limited to 127.0.0.1 and the memory server may be the remote one.

## 6. Paths left on disk

Server stopped by PID (60217); port 18097 has no listener; no headless Chrome process is left. I deleted nothing. Everything is under `<session scratchpad>/uat7-probe` (7.4 MB):

- Secrets of the stopped scratch instance only (random, used nowhere else):
  - `<session scratchpad>/uat7-probe/admin-token`
  - `<session scratchpad>/uat7-probe/operator-pass`
  - `<session scratchpad>/uat7-probe/req/auth.h`
  - `<session scratchpad>/uat7-probe/req/cookie`
  - `<session scratchpad>/uat7-probe/req/b_stepup.json`
- Database: `<session scratchpad>/uat7-probe/probe.db` with its `-shm` and `-wal` files beside it.
- Logs:
  - `<session scratchpad>/uat7-probe/logs/server.log`
  - `<session scratchpad>/uat7-probe/logs/probes.log` (75 lines, every curl probe)
- Scripts and settings (17 files): `<session scratchpad>/uat7-probe/*.sh`, `<session scratchpad>/uat7-probe/*.cjs`, `<session scratchpad>/uat7-probe/store.mjs`, `<session scratchpad>/uat7-probe/console-settings.json`.
- Request bodies and answers (46 more files, one of 1.2 MB): `<session scratchpad>/uat7-probe/req/*`.
- Screenshots (11): `<session scratchpad>/uat7-probe/shots/*.png`.
- Empty folders: `<session scratchpad>/uat7-probe/home` and `<session scratchpad>/uat7-probe/keys`.

A reboot or routine cleanup can clear this folder; copy the two screenshots named under FAIL-1 if they are wanted as evidence.

**Repository:** no edit, no new file, no git command that writes; no file in the repository changed after my server started. Two untracked paths that are not mine appeared before it started: `.claude/pending-approval.json` and `tests/uat/sessions/2026-11-28-session-7/`. The harness reported my background server task as failed with exit code 144; that is my own stop of it.

## TL;DR

**What happened.** I spent 25 minutes trying to break the two new console features on a throwaway local copy, by script and in a real Chrome browser. The Close button's server side held completely: nothing got past sign-in or the input checks, nothing was closed by mistake, and the log matched every close. Three problems turned up on the page, one minor and two cosmetic.

**What it means for you.**
1. On a narrow window, a folded card in a long-named project loses the words "NEEDS YOU", leaving only the orange edge. That breaks your own rule that colour is never the only signal.
2. If you read a commit approval's screen with the keyboard, the page throws the keyboard back to the top whenever anything updates.
3. After you close the last leftover tab of a removed machine, the page looks empty until you click "All machines".

**Next steps.** The orchestrating session logs these as BUGS rows and brings them to UAT-7 triage with the human test results. I changed nothing in the repository and wrote no decision sentinel.

**Waiting on you.** Only the triage choice for the three items, when the session asks.

**Options, with pros and cons.**
- A1: fix item 1 now, defer items 2 and 3. Pro: the accessibility rule is restored with one small stylesheet change. Con: two cosmetic rough edges stay for now.
- A2: fix all three before the human UAT-7 run. Pro: clean slate. Con: three bug-fix loops delay the session, and two of them are rare cases.
- A3: record all three as accepted residuals. Pro: no work. Con: item 1 stays in conflict with your accessibility rule.

**Recommendation.** A1. Item 1 is the only one that touches a rule you set and it shows up at ordinary window sizes; the other two need unusual situations and have a one-click or one-keypress recovery.

**If you do nothing.** Everything keeps running and nothing is unsafe. On a half-width window or a phone, a waiting card in a long-named project can look like any other line.

**Commands for you to run.** None.
