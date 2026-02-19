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
  const EVENT_SOURCES = new Set([
    "browser:console",
    "browser:network",
    "browser:dom",
  ]);

  // Listen for messages from the injected page script
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data._daibug !== true) return;

    const msg = event.data;
    if (!EVENT_SOURCES.has(msg.source)) return;
    chrome.runtime.sendMessage({
      source: msg.source,
      level: msg.level,
      payload: msg.payload,
    }).catch(() => {});
  });

  // Listen for commands from background (relayed from Hub)
  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "command") {
      // Forward command to page context via postMessage
      window.postMessage({ _daibug_command: true, command: message.command }, "*");
    }
  });

  // Inject the page-context interception script via src (CSP-compliant)
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("page-context.js");
  (document.head || document.documentElement).appendChild(script);
  script.onload = () => script.remove();
})();
