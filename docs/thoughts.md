# Frontend Debugging: Closing the AI-Browser Gap

## The Core Problem

The frontend is a runtime that lives in the browser—a sealed box from the AI's perspective. Unlike the terminal (transparent text streaming), the browser is a rendered, composited, stateful environment requiring human interpretation. Every piece of information passes through a human first, introducing delay, selection bias, and translation loss.

## What's Actually Needed

### Direct Console Access

Not screenshots—a live pipe. Every `console.log`, `console.error`, unhandled promise rejection, and uncaught exception streamed in real time with stack traces intact. Chrome DevTools Protocol (CDP) already exposes this, but no AI-usable integration exists yet.

### The DOM as Queryable Data

Screenshots require image interpretation and reverse-engineering. Instead, serialize the DOM tree with computed styles, layout boxes, ARIA attributes, z-indices, and scroll positions. Screenshots show what something looks like; the DOM shows why and where logic breaks.

### Network as Structured Events

Network tab data (URL, method, headers, response, timing, status) lives trapped in DevTools. Streaming as JSON events would surface failed auth tokens, CORS rejections, and race conditions in real time.

### Component State Snapshots

For React/Vue/Svelte, expose the component tree with current props and state—what React DevTools shows. Most rendering issues are wrong state, wrong props, or lifecycle problems. Live state at failure time pinpoints issues immediately.

### Error Boundaries with AI Hooks

Error boundaries could serialize component stack, state at crash time, and triggering events to be streamed to an agent.

### Interaction Replay

Backend has log replay. Frontend doesn't. A recorded event stream (clicks, inputs, scroll positions, timing) lets agents replay against code and find state divergence.

## Why This Doesn't Exist Yet

Browser tooling was designed for humans in DevTools, not agents. CDP exposes everything described, but nobody has built the layer routing CDP output to AI in real time. Playwright + AI wrappers are automation, not debugging.

---

## The Solution Architecture

### Unified Event Bus

The terminal and browser need a shared nervous system. A single event bus with both publishing to it and the AI agent subscribing.

```
Browser          Local Hub          AI Agent
─────────        ─────────          ────────
Extension  ──WebSocket──  Event Bus  ──  Claude Code
           ◀─ commands ──  (Node)    ◀──  Gemini CLI
```

### Developer Experience

```bash
npx devmind dev
```

This command:

1. Starts your dev server
2. Starts the hub
3. Prints `agent bridge ready on .devmind.sock`

The extension auto-connects to `localhost:4999`. The agent connects to the socket. Developer codes while the agent watches everything as a unified chronological stream.

### Event Stream Format

```json
{
  "source": "browser:console",
  "level": "error",
  "ts": 1708123456,
  "payload": {
    "message": "Cannot read properties of undefined",
    "stack": "at UserCard.jsx:34..."
  }
}

{
  "source": "browser:network",
  "level": "warn",
  "ts": 1708123457,
  "payload": {
    "url": "/api/user",
    "status": 401,
    "duration": 234
  }
}
```

The agent sees causal chains invisible when reading separate panels.

### Agent Control Surface

The agent queries the live page via CDP commands:

- Snapshot component tree
- Evaluate JavaScript in page context
- Get computed styles on selector
- Replay user interactions

---

## Implementation Plan

| Phase | Component         | Scope                                                                                          |
| ----- | ----------------- | ---------------------------------------------------------------------------------------------- |
| 1     | Hub (Node server) | WebSocket server, dev server pipe, stdio interface (~200 LOC)                                  |
| 2     | Extension         | CDP integration, console/network/DOM access, React hook integration                            |
| 3     | CLI Agent         | MCP server interface with tools: `get_browser_events`, `snapshot_dom`, `query_component_state` |
| 4     | Session Replay    | Record and serialize interaction events for bug reproduction                                   |

## Why This Is Buildable Now

- CDP: stable and documented
- MCP: new but straightforward
- WebSockets: trivial
- Extension APIs: well-trodden by existing tools

The missing piece is integrating these while thinking about frontend + AI + developer tooling simultaneously.

## MVP Scope (Weekend Build)

Hub + extension forwarding console errors + stdout pipe + `get_events` MCP tool.
