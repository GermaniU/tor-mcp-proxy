// Shared test helpers: a local HTTP server and a "circuit" that talks to it
// directly (no Tor), so request logic can be tested offline.
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";

export const directCircuit = {
  dispatcherFor: () => undefined, // undefined = undici's global dispatcher
  close: async () => {}
};

// Accepts any URL (the real guard would reject localhost).
export const allowAll = async (value) => new URL(value);

export async function startServer(handler) {
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    request.bodyText = Buffer.concat(chunks).toString("utf8");
    handler(request, response);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  return {
    port,
    url: (path, host = "127.0.0.1") => `http://${host}:${port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      })
  };
}

export function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(payload));
}

export function redirect(response, status, location, headers = {}) {
  response.writeHead(status, { location, ...headers });
  response.end();
}

// A full feature context (same wiring as production) whose circuits skip Tor
// and whose destination check allows the local test server.
export async function createTestContext({ downloadsDirectory, env = {}, probeSocks = async () => true, control } = {}) {
  const { loadConfig } = await import("../lib/app/config.js");
  const { createContext } = await import("../lib/app/server.js");
  const config = loadConfig({ TOR_MAX_RETRIES: "2", ...env });

  let circuits = 0;
  const newCircuit = () => ({ ...directCircuit, identity: `test-${(circuits += 1)}` });

  const context = createContext(
    { ...config, retryBackoffMs: 0 },
    {
      newCircuit,
      validate: allowAll,
      auditLog: () => {},
      probeSocks,
      // Never reach a real ControlPort from tests, even when env enables one.
      control: control ?? {
        enabled: config.control !== null,
        signalNewnym: async () => {
          throw new Error("test attempted to contact a real Tor ControlPort");
        }
      },
      ...(downloadsDirectory && { downloads: { directory: downloadsDirectory, maxBytes: 1_024 } })
    }
  );
  return { context, circuitsCreated: () => circuits };
}

// A fake Tor ControlPort: speaks just enough of the control protocol to test
// the client without Tor. Records every line it receives.
export async function startControlServer({
  methods = "COOKIE,SAFECOOKIE",
  cookieFile,
  expectAuth, // exact AUTHENTICATE line to accept; anything else gets 515
  signalReply = "250 OK",
  silent = false // accept the connection but never answer
} = {}) {
  const received = [];
  const sockets = new Set();

  const server = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (silent) return;

    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let end;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        received.push(line);
        socket.write(reply(line));
        if (line === "QUIT") socket.end();
      }
    });
  });

  function reply(line) {
    if (line === "PROTOCOLINFO 1") {
      const cookie = cookieFile ? ` COOKIEFILE="${cookieFile}"` : "";
      return `250-PROTOCOLINFO 1\r\n250-AUTH METHODS=${methods}${cookie}\r\n250-VERSION Tor="0.4.8.12"\r\n250 OK\r\n`;
    }
    if (line.startsWith("AUTHENTICATE")) {
      return expectAuth === undefined || line === expectAuth
        ? "250 OK\r\n"
        : "515 Authentication failed: Wrong length on authentication cookie.\r\n";
    }
    if (line === "SIGNAL NEWNYM") return `${signalReply}\r\n`;
    if (line === "QUIT") return "250 closing connection\r\n";
    return "510 Unrecognized command\r\n";
  }

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    port: server.address().port,
    received,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(resolve);
      })
  };
}

// A port nobody listens on, to exercise "connection refused".
export async function closedPort() {
  const server = createTcpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
