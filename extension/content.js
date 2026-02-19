/**
 * Daibug — Content Script
 *
 * Injected into localhost pages. Injects a page-context script that
 * intercepts console, errors, fetch, and XHR. Relays captured events
 * to the background service worker.
 *
 * Uses script.src (not script.textContent) to comply with Chrome's
 * Content Security Policy which blocks inline scripts.
 */

(function () {
  // Only run on localhost or 127.0.0.1
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return;
  const HUB_CANDIDATE_PORTS = [
    4999,
    4850,
    4851,
    4860,
    4861,
    4870,
    4871,
    4875,
    4876,
  ];
  const DISCOVERY_INTERVAL = 400;
  const MAX_RECONNECT_DELAY = 3000;
  const hubs = new Map();
  const EVENT_SOURCES = new Set([
    "browser:console",
    "browser:network",
    "browser:dom",
  ]);

  function getHub(port) {
    let hub = hubs.get(port);
    if (!hub) {
      hub = { ws: null, reconnectDelay: 250, reconnectTimer: null };
      hubs.set(port, hub);
    }
    return hub;
  }

  function forwardCommand(command) {
    if (typeof command !== "string") return;
    window.postMessage({ _daibug_command: true, command }, "*");
  }

  function scheduleReconnect(port) {
    const hub = getHub(port);
    if (hub.reconnectTimer) return;
    hub.reconnectTimer = setTimeout(() => {
      hub.reconnectTimer = null;
      hub.reconnectDelay = Math.min(hub.reconnectDelay * 2, MAX_RECONNECT_DELAY);
      connectToPort(port);
    }, hub.reconnectDelay);
  }

  function connectToPort(port) {
    const hub = getHub(port);
    if (
      hub.ws &&
      (hub.ws.readyState === WebSocket.OPEN ||
        hub.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      const ws = new WebSocket("ws://127.0.0.1:" + port);
      hub.ws = ws;

      ws.onopen = () => {
        hub.reconnectDelay = 250;
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "command") {
            forwardCommand(data.command);
          }
        } catch {}
      };

      ws.onclose = () => {
        if (hub.ws === ws) {
          hub.ws = null;
          scheduleReconnect(port);
        }
      };

      ws.onerror = () => {};
    } catch {}
  }

  function discoverAll() {
    for (const port of HUB_CANDIDATE_PORTS) {
      connectToPort(port);
    }
  }

  function sendToOpenHubs(eventPayload) {
    const raw = JSON.stringify(eventPayload);
    let sent = false;
    for (const [, hub] of hubs) {
      if (hub.ws && hub.ws.readyState === WebSocket.OPEN) {
        hub.ws.send(raw);
        sent = true;
      }
    }
    return sent;
  }

  // Listen for messages from the injected page script
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data._daibug !== true) return;

    const msg = event.data;
    if (!EVENT_SOURCES.has(msg.source)) return;
    const payload = {
      source: msg.source,
      level: msg.level,
      payload: msg.payload,
    };

    // Prefer direct WS relay for deterministic low-latency in E2E.
    // Fall back to background relay if no WS is currently open.
    const sent = sendToOpenHubs(payload);
    if (!sent) {
      chrome.runtime.sendMessage(payload).catch(() => {});
    }
  });

  // Listen for commands from background (relayed from Hub)
  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "command") {
      forwardCommand(message.command);
    }
  });

  discoverAll();
  setInterval(discoverAll, DISCOVERY_INTERVAL);

  // Wake the service worker and trigger immediate hub discovery on localhost pages.
  chrome.runtime.sendMessage({ type: "daibug_page_ready" }).catch(() => {});

  // Inject the page-context interception script via src (CSP-compliant)
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("page-context.js");
  (document.head || document.documentElement).appendChild(script);
  script.onload = () => script.remove();
})();
