/**
 * tests/helpers/test-page-server.ts
 *
 * A minimal HTTP server that serves test pages for Playwright e2e tests.
 * Uses Bun.serve() — no external dependencies.
 *
 * Routes:
 *   GET /               → basic HTML page
 *   GET /react-app      → page with React 18 loaded and a simple component tree
 *   GET /api/ok         → 200 JSON response
 *   GET /api/post-test  → 200 (accepts POST too)
 *   GET /not-found      → 404
 *   GET /internal-error → 500
 *   GET /api/xhr-*      → 404 (for XHR test)
 */

export interface TestPageServer {
  stop: () => void;
  port: number;
}

export async function createTestPageServer(
  port: number,
): Promise<TestPageServer> {
  const BASIC_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Daibug Test Page</title></head>
<body>
  <h1>Daibug Test Page</h1>
  <p>This page is used for Playwright e2e tests.</p>
</body>
</html>`;

  // React 18 app with a simple component tree for state capture tests
  const REACT_APP_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Daibug React Test App</title>
  <script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
</head>
<body>
  <div id="root"></div>
  <script>
    const { createElement: h, useState } = React;

    function Counter({ label }) {
      const [count, setCount] = useState(0);
      return h('div', { className: 'counter' },
        h('span', null, label + ': ' + count),
        h('button', { onClick: () => setCount(c => c + 1) }, 'Increment')
      );
    }

    function UserCard({ name, role }) {
      return h('div', { className: 'user-card' },
        h('h2', null, name),
        h('p', null, role)
      );
    }

    function App() {
      return h('div', { className: 'app' },
        h('h1', null, 'Test React App'),
        h(Counter, { label: 'Clicks' }),
        h(UserCard, { name: 'Test User', role: 'Developer' })
      );
    }

    const root = ReactDOM.createRoot(document.getElementById('root'));
    root.render(h(App, null));
  </script>
</body>
</html>`;

  const server = Bun.serve({
    port,
    fetch(req) {
      const url = new URL(req.url);

      if (url.pathname === "/") {
        return new Response(BASIC_HTML, {
          headers: { "Content-Type": "text/html" },
        });
      }

      if (url.pathname === "/react-app") {
        return new Response(REACT_APP_HTML, {
          headers: { "Content-Type": "text/html" },
        });
      }

      if (url.pathname === "/api/ok" || url.pathname === "/api/post-test") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/internal-error") {
        return new Response(
          JSON.stringify({ error: "Internal Server Error" }),
          {
            status: 500,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      // Everything else → 404 (covers /not-found, /api/xhr-*, etc.)
      return new Response(JSON.stringify({ error: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  return {
    stop: () => server.stop(),
    port,
  };
}
