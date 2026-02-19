# Daibug — Executive Summary

Last updated: 2026-02-19

## What is Daibug?

A browser-to-CLI AI debugging bridge. It captures console errors, network failures, DOM snapshots, and React component state from a live browser, streams them to a local Hub, and exposes them to AI agents via MCP (Model Context Protocol) tools.

## Project Status

| Phase | Name | Status | Tests |
|-------|------|--------|-------|
| Phase 1 | The Hub | COMPLETE | 87/87 |
| Phase 2 | The Extension | COMPLETE | 136/136 non-E2E + 21/21 E2E |
| Phase 3 | The Agent Bridge | IN PROGRESS | 58/59 unit, integration blocked |
| Phase 4 | Session Replay & Intelligence | Not started | — |

## Phase 3 — Current Sprint

### What's Done

All code implemented:
- 7 MCP tools (get_events, get_network_log, snapshot_dom, get_component_state, evaluate_in_browser, replay_interactions, clear_events)
- JSON-RPC 2.0 server with `tools/list` and `tools/call` routing
- Hub extended with event listeners, interactions buffer, browser event/interaction WS ingestion
- CLI `--mcp` flag for MCP server startup
- `@modelcontextprotocol/sdk` added as dependency

### What's Blocked

3 open issues prevent full test suite green:

1. **ISS-006** (1 test) — Test helper bug: uses `null ?? "evaluation-result"` which JavaScript evaluates to `"evaluation-result"`, not `null`. Cannot fix without modifying test file.

2. **ISS-007** (3-5 tests, intermittent) — Windows TCP port release timing. `hub.stop()` doesn't release ports fast enough between test iterations, causing EADDRINUSE. Needs hub lifecycle restructuring.

3. **ISS-008** (1 test) — Race condition: child process spawns before HTTP/WS servers in `start()`, so dev server output events arrive before test can register listeners. Fix: move child spawn after server setup.

### Risk Assessment

- ISS-007 and ISS-008 are **fixable** with hub.ts changes (reorder start/stop operations)
- ISS-006 requires a **1-character test fix** (`??` → explicit undefined check) — or accepting 1 known-failing test
- No architectural issues — the MCP tool logic, server routing, and event pipeline are all correct
- Phase 1+2 regression risk is low but needs verification after hub.ts changes
