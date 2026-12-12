// Composition root: the only place that reads configuration and wires
// concrete implementations (Tor circuits, sessions, audit log) into the
// features. Everything below it receives its dependencies explicitly.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { tools as defaultTools } from "../features/index.js";
import { createAuditLog } from "../shared/log.js";
import { assertAllowedDestination } from "../shared/net/destination.js";
import { SessionStore } from "../shared/net/sessions.js";
import { signalNewnym } from "../shared/net/control.js";
import { createCircuitFactory, probeSocks } from "../shared/net/tor.js";
import { WebClient } from "../shared/net/web-client.js";
import { errorFailure, validationFailure } from "../shared/mcp/results.js";
import { loadConfig } from "./config.js";

const DEFAULT_SOCKS_PORT = 1080;

// Builds the dependencies every feature handler receives as its context.
// `overrides` lets tests replace any piece (e.g. circuits that skip Tor).
export function createContext(config, overrides = {}) {
  const newCircuit = overrides.newCircuit ?? createCircuitFactory(config);

  const web =
    overrides.web ??
    new WebClient({
      newCircuit,
      userAgent: config.userAgent,
      timeoutMs: config.requestTimeoutMs,
      maxRetries: config.maxRetries,
      retryBackoffMs: config.retryBackoffMs,
      maxResponseBytes: config.maxResponseBytes,
      validate: overrides.validate ?? ((url) => assertAllowedDestination(url, { localDnsCheck: config.localDnsCheck }))
    });

  const sessions =
    overrides.sessions ??
    new SessionStore({ newCircuit, ttlMs: config.sessionTtlMs, maxSessions: config.maxSessions });

  return {
    web,
    sessions,
    status: createStatusInfo(config, overrides.probeSocks),
    control: overrides.control ?? createControl(config.control),
    downloads: overrides.downloads ?? { directory: config.downloadDir, maxBytes: config.maxDownloadBytes },
    auditLog: overrides.auditLog ?? createAuditLog(config.logPath)
  };
}

// The Tor ControlPort handle features receive. Credentials stay captured in
// here; with no TOR_CONTROL_PORT it is disabled and never opens a socket.
export function createControl(settings) {
  return {
    enabled: settings !== null,
    signalNewnym: () => signalNewnym(settings)
  };
}

// What `server_status` may reveal: configuration limits plus the SOCKS
// endpoint as host:port. SOCKS credentials, the audit log path and the
// ControlPort settings never leave this function (only booleans do).
export function createStatusInfo(config, probe) {
  const { host, port } = socksEndpoint(config.socksUrl);

  return {
    version: config.serverVersion,
    socks: host === null ? "(invalid TOR_SOCKS5)" : `${host}:${port}`,
    probeSocks: probe ?? (() => (host === null ? Promise.resolve(false) : probeSocks({ host: probeHost(host), port }))),
    rotateIdentity: config.rotateIdentity,
    maxRetries: config.maxRetries,
    requestTimeoutMs: config.requestTimeoutMs,
    maxResponseBytes: config.maxResponseBytes,
    maxDownloadBytes: config.maxDownloadBytes,
    auditLogEnabled: Boolean(config.logPath),
    newIdentityEnabled: config.control !== null
  };
}

function socksEndpoint(socksUrl) {
  try {
    const { hostname, port } = new URL(socksUrl);
    return { host: hostname, port: Number(port) || DEFAULT_SOCKS_PORT };
  } catch {
    return { host: null, port: null };
  }
}

// URL hostnames keep the brackets around IPv6 literals; sockets want them bare.
const probeHost = (host) => host.replace(/^\[|\]$/g, "");

export function createServer({ config = loadConfig(), tools = defaultTools, ...overrides } = {}) {
  const server = new McpServer({ name: config.serverName, version: config.serverVersion });
  const context = createContext(config, overrides);

  for (const tool of tools) {
    server.registerTool(tool.name, tool.definition, async (input) => {
      const parsed = tool.schema.safeParse(input ?? {});
      if (!parsed.success) {
        return validationFailure(parsed.error);
      }

      context.auditLog({ tool: tool.name, ...tool.logFields(parsed.data) });

      try {
        return await tool.handler(parsed.data, context);
      } catch (error) {
        // Handlers report expected failures themselves; this is a last resort
        // so an unexpected bug never crashes the stdio server.
        return errorFailure(error);
      }
    });
  }

  return server;
}
