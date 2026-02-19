# Daibug — Known Issues

---

## ISS-001: bun + Playwright hangs on Windows

**Status:** Open
**Severity:** Low (test infrastructure only — no product impact)
**Discovered:** 2026-02-19 (Phase 2)
**Affects:** 3 E2E test files (`e2e-console.test.ts`, `e2e-network.test.ts`, `e2e-dom-react-reconnect.test.ts`)

### Description

Any Playwright browser launch (`chromium.launch()`, `chromium.launchPersistentContext()`) hangs indefinitely when called from bun 1.3.9 on Windows. The same calls work instantly under node.

This is not specific to extensions or persistent contexts — even a bare `chromium.launch()` with no arguments hangs. Root cause is bun's child_process pipe/IPC handling, which doesn't match what Playwright's browser process management expects.

### Product Impact

None. Daibug's runtime (Hub, Extension) does not use Playwright. This only affects the automated E2E test suite.

The 49 non-E2E Phase 2 tests pass and cover all source detection, hub extensions, and extension structure logic. The E2E tests verify the full browser-to-hub pipeline end-to-end.

### Reproduction

```bash
# Hangs (bun)
bun -e "const { chromium } = require('playwright'); chromium.launch().then(b => { console.log('ok'); b.close(); })"

# Works (node)
node -e "const { chromium } = require('playwright'); chromium.launch().then(b => { console.log('ok'); b.close(); })"
```

### Workarounds

1. **Run E2E tests via node** — use a node-compatible test runner (vitest, jest) for the 3 E2E files only
2. **Run E2E in CI on Linux** — bun + Playwright may work on non-Windows platforms
3. **Wait for bun fix** — monitor bun releases for child_process improvements
