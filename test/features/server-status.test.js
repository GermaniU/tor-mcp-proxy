// server_status: sanitised configuration + a local TCP probe, never HTTP.
import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { serverStatusTool } from "../../lib/features/server-status/index.js";
import { loadConfig } from "../../lib/app/config.js";
import { createServer } from "../../lib/app/server.js";
import { createTestContext } from "../support.js";

const text = (result) => result.content[0].text;

test("server_status reports the effective configuration", async () => {
  const { context } = await createTestContext({
    env: { TOR_MAX_RETRIES: "1", TOR_REQUEST_TIMEOUT_MS: "30000", TOR_ROTATE_IDENTITY: "false" }
  });
  context.sessions.getOrCreate("a");
  context.sessions.getOrCreate("b");

  const result = await serverStatusTool.handler({}, context);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, {
    version: loadConfig({}).serverVersion,
    socks: "127.0.0.1:9050",
    socks_reachable: true,
    rotate_identity: false,
    max_retries: 1,
    request_timeout_ms: 30_000,
    max_response_bytes: 1_048_576,
    max_download_bytes: 10_485_760,
    active_sessions: 2,
    audit_log_enabled: false,
    new_identity_enabled: false
  });
  assert.match(text(result), /SOCKS: 127\.0\.0\.1:9050 \(reachable\)/);
});

test("server_status shows new_identity as enabled without exposing the ControlPort settings", async () => {
  const { context } = await createTestContext({
    env: { TOR_CONTROL_PORT: "127.0.0.1:19051", TOR_CONTROL_PASSWORD: "hunter2-control", TOR_CONTROL_COOKIE_PATH: "/secret/run/cookie" }
  });

  const result = await serverStatusTool.handler({}, context);
  assert.equal(result.structuredContent.new_identity_enabled, true);
  const everything = JSON.stringify(result);
  for (const secret of ["hunter2-control", "/secret/run", "19051"]) {
    assert.ok(!everything.includes(secret), `leaked ${secret}`);
  }
});

test("server_status never leaks SOCKS credentials or the audit log path", async () => {
  const { context } = await createTestContext({
    env: { TOR_SOCKS5: "socks5://alice:hunter2@10.1.2.3:9150", TOR_LOG_PATH: "/var/secret-dir/audit.jsonl" }
  });

  const result = await serverStatusTool.handler({}, context);
  const everything = JSON.stringify(result);
  for (const secret of ["alice", "hunter2", "secret-dir", "audit.jsonl"]) {
    assert.ok(!everything.includes(secret), `leaked ${secret}`);
  }
  assert.equal(result.structuredContent.socks, "10.1.2.3:9150");
  assert.equal(result.structuredContent.audit_log_enabled, true);
});

test("server_status reports an unreachable SOCKS port", async () => {
  const { context } = await createTestContext({ probeSocks: async () => false });
  const result = await serverStatusTool.handler({}, context);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.socks_reachable, false);
  assert.match(text(result), /unreachable/);
});

test("server_status makes no HTTP request, only the TCP probe", async () => {
  const { context } = await createTestContext();
  const forbidden = () => assert.fail("server_status must not use the web client");
  let probes = 0;
  const strictContext = {
    ...context,
    web: new Proxy({}, { get: () => forbidden }),
    status: { ...context.status, probeSocks: async () => (probes += 1) > 0 }
  };

  const result = await serverStatusTool.handler({}, strictContext);
  assert.equal(result.structuredContent.socks_reachable, true);
  assert.equal(probes, 1);
});

test("server_status over the MCP protocol (outputSchema validated by the SDK)", async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer({ probeSocks: async () => true }).connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  try {
    const result = await client.callTool({ name: "server_status", arguments: {} });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.socks_reachable, true);
    assert.equal(result.structuredContent.active_sessions, 0);
  } finally {
    await client.close();
  }
});
