/**
 * Daibug — Content Script
 *
 * Injected into localhost pages. Injects a page-context script that
 * intercepts console, errors, fetch, and XHR. Relays captured events
 * to the background service worker.
 */

(function () {
  // Only run on localhost or 127.0.0.1
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return;

  // Listen for messages from the injected page script
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data || event.data._daibug !== true) return;

    const msg = event.data;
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

  // Inject the page-context interception script
  const script = document.createElement("script");
  script.textContent = `(${pageContextScript.toString()})();`;
  (document.head || document.documentElement).appendChild(script);
  script.remove();

  function pageContextScript() {
    // Guard against double injection
    if (window.__daibug_injected) return;
    window.__daibug_injected = true;

    function send(source, level, payload) {
      window.postMessage({ _daibug: true, source, level, payload }, "*");
    }

    function getStack() {
      try {
        throw new Error();
      } catch (e) {
        return e.stack || "";
      }
    }

    // ─── Console interception ──────────────────────────────────────

    const originalConsole = {
      log: console.log.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
      debug: console.debug.bind(console),
    };

    const levelMap = { log: "info", warn: "warn", error: "error", debug: "debug" };

    for (const [method, level] of Object.entries(levelMap)) {
      console[method] = function (...args) {
        const message = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
        send("browser:console", level, { message, stack: getStack() });
        return originalConsole[method](...args);
      };
    }

    // ─── Uncaught errors ───────────────────────────────────────────

    const originalOnError = window.onerror;
    window.onerror = function (message, source, lineno, colno, error) {
      send("browser:console", "error", {
        message: String(message),
        stack: error ? error.stack || "" : "",
        source,
        lineno,
        colno,
      });
      if (originalOnError) return originalOnError.call(this, message, source, lineno, colno, error);
    };

    const originalOnUnhandled = window.onunhandledrejection;
    window.onunhandledrejection = function (event) {
      const reason = event.reason;
      const message = reason instanceof Error ? reason.message : String(reason);
      const stack = reason instanceof Error ? reason.stack || "" : "";
      send("browser:console", "error", { message, stack, type: "unhandledrejection" });
      if (originalOnUnhandled) return originalOnUnhandled.call(this, event);
    };

    // ─── Fetch interception ────────────────────────────────────────

    const originalFetch = window.fetch;
    window.fetch = function (...args) {
      const req = new Request(...args);
      const url = req.url;
      const method = req.method;
      const startTime = performance.now();

      return originalFetch.apply(this, args).then(
        (response) => {
          const duration = Math.round(performance.now() - startTime);
          const status = response.status;
          const level = status >= 400 ? "error" : "info";
          send("browser:network", level, { url, method, status, duration });
          return response;
        },
        (error) => {
          const duration = Math.round(performance.now() - startTime);
          send("browser:network", "error", {
            url,
            method,
            status: 0,
            duration,
            error: error.message,
          });
          throw error;
        },
      );
    };

    // ─── XHR interception ──────────────────────────────────────────

    const originalXHROpen = XMLHttpRequest.prototype.open;
    const originalXHRSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      this._daibug = { method, url: String(url), startTime: 0 };
      return originalXHROpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function () {
      if (this._daibug) {
        this._daibug.startTime = performance.now();
        this.addEventListener("loadend", function () {
          const duration = Math.round(performance.now() - this._daibug.startTime);
          const status = this.status;
          const level = status >= 400 ? "error" : "info";
          send("browser:network", level, {
            url: this._daibug.url,
            method: this._daibug.method,
            status,
            duration,
          });
        });
      }
      return originalXHRSend.apply(this, arguments);
    };

    // ─── Command handler ───────────────────────────────────────────

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (!event.data || !event.data._daibug_command) return;

      const command = event.data.command;
      if (command === "snapshot_dom") {
        const snapshot = document.documentElement.outerHTML;
        const nodeCount = document.querySelectorAll("*").length;
        send("browser:dom", "info", { trigger: "on-demand", nodeCount, snapshot });
      } else if (command === "capture_react") {
        captureReactTree();
      }
    });

    function captureReactTree() {
      const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      if (!hook || !hook.renderers) {
        send("browser:dom", "info", {
          type: "react-tree",
          components: [],
          error: "React DevTools hook not found",
        });
        return;
      }

      const components = [];

      try {
        // Walk the fiber tree from each root
        hook.renderers.forEach((renderer, id) => {
          const roots = hook.getFiberRoots ? hook.getFiberRoots(id) : null;
          if (!roots) return;
          roots.forEach((root) => {
            if (root.current) {
              walkFiber(root.current, components);
            }
          });
        });
      } catch (e) {
        // fallback: try to find fibers via DOM
        try {
          const rootEl = document.getElementById("root") || document.getElementById("__next");
          if (rootEl) {
            const fiberKey = Object.keys(rootEl).find((k) => k.startsWith("__reactFiber$"));
            if (fiberKey) {
              walkFiber(rootEl[fiberKey], components);
            }
          }
        } catch {
          // ignore
        }
      }

      send("browser:dom", "info", { type: "react-tree", components });
    }

    function walkFiber(fiber, components, depth) {
      if (!fiber || (depth || 0) > 50) return;
      depth = depth || 0;

      if (typeof fiber.type === "function") {
        const name = fiber.type.displayName || fiber.type.name || "Anonymous";
        const state = fiber.memoizedState;
        const props = fiber.memoizedProps;
        components.push({
          name,
          depth,
          hasState: state !== null && state !== undefined,
          propKeys: props ? Object.keys(props) : [],
        });
      }

      if (fiber.child) walkFiber(fiber.child, components, depth + 1);
      if (fiber.sibling) walkFiber(fiber.sibling, components, depth);
    }
  }
})();
