// Runtime configuration, read from environment variables by the composition
// root (lib/app/server.js) and passed down explicitly — no module reads
// process.env on its own. Every value has a safe default; see README.md.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const packageJson = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

// Parses an env-var-style integer with a fallback and inclusive bounds, so
// operators can tune limits without touching code.
export function parseBoundedInt(rawValue, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

export function parseBoolean(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    return fallback;
  }

  return !/^(0|false|no|off)$/i.test(rawValue.trim());
}

const LOOPBACK_V4 = /^127\.(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){2}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

export function isLoopbackHost(host) {
  return host === "localhost" || host === "::1" || LOOPBACK_V4.test(host);
}

// Parses TOR_CONTROL_PORT (`port`, `host:port` or `[v6]:port`) into the Tor
// ControlPort settings, or `null` when unset (new_identity disabled). The
// control protocol carries the password / auth cookie in clear text, so any
// non-loopback host is refused here. Error messages never echo the credentials.
export function parseControlConfig(env) {
  const raw = (env.TOR_CONTROL_PORT ?? "").trim();
  if (raw === "") {
    return null;
  }

  const match = /^(\d+)$/.exec(raw) ?? /^\[([^\]]+)\]:(\d+)$/.exec(raw) ?? /^([^:[\]]+):(\d+)$/.exec(raw);
  const port = Number(match?.at(-1));
  if (!match || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Invalid TOR_CONTROL_PORT: use `port` or `host:port` (port 1-65535), e.g. 9051 or 127.0.0.1:9051.");
  }

  const host = match.length === 3 ? match[1] : "127.0.0.1";
  if (!isLoopbackHost(host)) {
    throw new Error(
      "TOR_CONTROL_PORT must point to a loopback host (127.0.0.0/8, ::1 or localhost): the control protocol sends the " +
        "password or auth cookie unencrypted, so it must never cross the network."
    );
  }

  return { host, port, password: env.TOR_CONTROL_PASSWORD ?? "", cookiePath: env.TOR_CONTROL_COOKIE_PATH ?? "" };
}

export function loadConfig(env = process.env) {
  return Object.freeze({
    serverName: packageJson.name,
    serverVersion: packageJson.version,

    // Tor SOCKS5 endpoint. Hostnames are sent to the proxy unresolved, so Tor
    // (not the local resolver) performs DNS resolution.
    socksUrl: env.TOR_SOCKS5 || "socks5://127.0.0.1:9050",

    // A random SOCKS username/password per call makes Tor route it over an
    // independent circuit (IsolateSOCKSAuth). Disable for non-Tor proxies that
    // treat those fields as real credentials.
    rotateIdentity: parseBoolean(env.TOR_ROTATE_IDENTITY, true),

    // Resolve hostnames locally to reject private addresses. OFF by default
    // because it leaks every visited hostname to the local DNS resolver. Only
    // useful when TOR_SOCKS5 points at a non-Tor proxy.
    localDnsCheck: parseBoolean(env.TOR_LOCAL_DNS_CHECK, false),

    maxRetries: parseBoundedInt(env.TOR_MAX_RETRIES, 3, { min: 0, max: 5 }),
    retryBackoffMs: 250,
    requestTimeoutMs: parseBoundedInt(env.TOR_REQUEST_TIMEOUT_MS, 45_000, { min: 1_000, max: 120_000 }),
    maxRedirects: 10,
    maxResponseBytes: parseBoundedInt(env.TOR_MAX_RESPONSE_BYTES, 1_048_576, { min: 1_024, max: 10_485_760 }),
    maxDownloadBytes: parseBoundedInt(env.TOR_MAX_DOWNLOAD_BYTES, 10_485_760, { min: 1_024, max: 52_428_800 }),

    // download_file never writes outside this directory.
    downloadDir: resolve(env.TOR_DOWNLOAD_DIR || join(homedir(), "Downloads", "tor-mcp-proxy")),

    // Matches Tor Browser (Firefox ESR on Windows) so requests blend in with
    // the largest Tor user population instead of standing out as Chrome-over-Tor.
    userAgent: env.TOR_USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0",

    // Opt-in Tor ControlPort (SIGNAL NEWNYM for the new_identity tool). `null`
    // = disabled. Holds credentials: never log or print this object.
    control: parseControlConfig(env),

    // Opt-in JSONL audit log. Empty string disables logging.
    logPath: env.TOR_LOG_PATH || "",

    sessionTtlMs: 30 * 60 * 1000,
    maxSessions: 100
  });
}

