// server_status — effective (sanitised) configuration and SOCKS reachability.
// Makes no HTTP request: the only I/O is the local TCP probe supplied by the
// composition root through `context.status`.
import { z } from "zod";
import { structuredSuccess } from "../../shared/mcp/results.js";

const inputShape = {};
const outputShape = {
  version: z.string(),
  socks: z.string(),
  socks_reachable: z.boolean(),
  rotate_identity: z.boolean(),
  max_retries: z.number(),
  request_timeout_ms: z.number(),
  max_response_bytes: z.number(),
  max_download_bytes: z.number(),
  active_sessions: z.number(),
  audit_log_enabled: z.boolean(),
  new_identity_enabled: z.boolean()
};

export const serverStatusTool = {
  name: "server_status",
  definition: {
    title: "Server Status",
    description:
      "Report the server's effective configuration (SOCKS endpoint without credentials, retry/timeout/size limits, " +
      "active sessions) and whether the Tor SOCKS port accepts TCP connections. Makes no network request.",
    inputSchema: inputShape,
    outputSchema: outputShape,
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true }
  },
  schema: z.object(inputShape).strict(),
  logFields: () => ({}),
  handler: serverStatus
};

export async function serverStatus(_input, { status, sessions }) {
  const { probeSocks, ...settings } = status;
  sessions.evictExpired();
  const socksReachable = await probeSocks();

  const data = {
    version: settings.version,
    socks: settings.socks,
    socks_reachable: socksReachable,
    rotate_identity: settings.rotateIdentity,
    max_retries: settings.maxRetries,
    request_timeout_ms: settings.requestTimeoutMs,
    max_response_bytes: settings.maxResponseBytes,
    max_download_bytes: settings.maxDownloadBytes,
    active_sessions: sessions.size,
    audit_log_enabled: settings.auditLogEnabled,
    new_identity_enabled: settings.newIdentityEnabled
  };

  return structuredSuccess(
    [
      `Version: ${data.version}`,
      `SOCKS: ${data.socks} (${socksReachable ? "reachable" : "unreachable"})`,
      `Rotate identity: ${data.rotate_identity ? "on" : "off"}`,
      `Max retries: ${data.max_retries}`,
      `Request timeout: ${data.request_timeout_ms} ms`,
      `Max response: ${data.max_response_bytes} bytes`,
      `Max download: ${data.max_download_bytes} bytes`,
      `Active sessions: ${data.active_sessions}`,
      `Audit log: ${data.audit_log_enabled ? "enabled" : "disabled"}`,
      `new_identity: ${data.new_identity_enabled ? "enabled" : "disabled (set TOR_CONTROL_PORT to enable)"}`
    ].join("\n"),
    data
  );
}
