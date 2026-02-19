/**
 * Daibug — Background Service Worker
 *
 * Maintains a WebSocket connection to the Hub and relays messages
 * between content scripts, devtools panel, and the Hub.
 */

const HUB_WS_URL = "ws://127.0.0.1:4999";
const MAX_RECONNECT_DELAY = 30000;

let ws = null;
let reconnectDelay = 1000;
let reconnectTimer = null;

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    ws = new WebSocket(HUB_WS_URL);

    ws.onopen = () => {
      reconnectDelay = 1000;
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        // If hub sends a command, relay to all extension contexts
        if (data.type === "command") {
          chrome.runtime.sendMessage(data).catch(() => {});
        }
      } catch {
        // ignore malformed messages
      }
    };

    ws.onclose = () => {
      ws = null;
      scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will fire after onerror
    };
  } catch {
    ws = null;
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY);
    connect();
  }, reconnectDelay);
}

function sendToHub(event) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

// Listen for messages from content scripts and devtools panel
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.source && message.level && message.payload) {
    sendToHub(message);
  }
  sendResponse({ ok: true });
  return false;
});

// Start connection
connect();
