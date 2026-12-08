# UAT-7 — automated suite (controller, 2026-11-28)

Tree: `e69f399` (main = origin/main). Deployed on VM 1093: `4b2b114` (`x-pantheon-build: 4b2b114`, read 2026-11-28).
The four commits after `4b2b114` change a check script, tests and documents, not the service code. Run on macOS,
Node 25.9.0, started 2026-11-28 17:57 UTC. `npm test` ran with `BRIDGE_MCP_URL` and `BRIDGE_MCP_TOKEN` set empty, so
the two live bridge tests did not run.

| Service | lint | tsc --noEmit | build | npm test | npm audit --omit=dev --audit-level=high |
|---|---|---|---|---|---|
| control-plane | rc=0 | rc=0 | rc=0 | rc=0 — `Test Files 79 passed \| 1 skipped (80)`, `Tests 1572 passed \| 7 skipped \| 1 todo (1580)` | rc=0 — `found 0 vulnerabilities` |
| obsidian-mcp | rc=0 | rc=0 | rc=0 | rc=0 — `Test Files 3 passed (3)`, `Tests 52 passed (52)` | rc=0 — `found 0 vulnerabilities` |

The first `tsc --noEmit` attempt exited 1 in both services with `error TS5058: The specified path does not exist:
'tsconfig.json'`: the controller's command ran from the repository root. Re-run with
`services/<name>/node_modules/.bin/tsc --noEmit -p services/<name>/tsconfig.json`: rc=0 in both.

`/bin/bash tests/test-check-phase-gate-noninteractive.sh` (run by hand, not in CI): last line `all cases passed`.

GitHub CI: the newest run on `main` is 45433715559 on `47fef21`, `completed success`. No run exists for `e69f399`
(`gh run list --branch main --limit 1`, 2026-11-28); that commit changes one sentence in `BUGS.md`.

Not covered by the automated suite (human scenarios in the session page): the collapsed cards and the ✕ Close control
in Zen, including the keyboard; a new session in a closed project on a real machine; the shell drawer opened with
Ctrl + semicolon; the copy-only A1 button and Dismiss on a real reply question; a revoked keycard against the live
service and its journal lines; a real commit approval answered from the ◆ Pantheon card. Not covered anywhere in
UAT-7: ✕ Close in Safari or with a screen reader, and `claude --resume` of a closed session on a real machine (the
store and page tests cover the resume rule).
