// new_identity: opt-in SIGNAL NEWNYM through Tor's ControlPort. No Tor needed:
// the control client is replaced by a stub or pointed at a fake ControlPort.
import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../../lib/app/config.js";
import { createContext, createServer } from "../../lib/app/server.js";
import { NEWNYM_COOLDOWN_MS, newIdentityTool } from "../../lib/features/new-identity/index.js";
import { ControlPortError } from "../../lib/shared/net/control.js";
import { createTestContext, startControlServer } from "../support.js";

const text = (result) => result.content[0].text;

// A context whose control client is a stub that records its calls.
async function stubbedContext({ enabled = true, signalNewnym } = {}) {
  const calls = [];
  const control = {
    enabled,
    signalNewnym: async () => {
      calls.push(1);
      await signalNewnym?.();
    }
  };
  const { context } = await createTestContext({ control, env: enabled ? { TOR_CONTROL_PORT: "9051" } : {} });
  return { context, calls };
}

test("new_identity is disabled by default and explains how to enable it", async () => {
  const { context, calls } = await stubbedContext({ enabled: false });

  const result = await newIdentityTool.handler({}, context);
  assert.equal(result.isError, true);
  assert.match(text(result), /TOR_CONTROL_PORT/);
  assert.match(text(result), /ControlPort 9051/);
  assert.match(text(result), /CookieAuthentication 1/);
  assert.equal(calls.length, 0);
});

test("new_identity sends NEWNYM once and reports that sessions are affected too", async () => {
  const { context, calls } = await stubbedContext();

  const result = await newIdentityTool.handler({}, context);
  assert.equal(result.isError, undefined);
  assert.match(text(result), /NEWNYM/);
  assert.match(text(result), /session_id/);
  assert.equal(calls.length, 1);
});

test("a second call inside 10 s is answered locally with the remaining wait", async () => {
  const { context, calls } = await stubbedContext();
  let clock = 1_000_000;
  const options = { now: () => clock };

  assert.equal((await newIdentityTool.handler({}, context, options)).isError, undefined);

  clock += 3_000;
  const limited = await newIdentityTool.handler({}, context, options);
  assert.equal(limited.isError, true);
  assert.match(text(limited), /7 s/);
  assert.equal(calls.length, 1, "Tor must not be contacted while rate limited");

  clock += NEWNYM_COOLDOWN_MS - 3_000;
  assert.equal((await newIdentityTool.handler({}, context, options)).isError, undefined);
  assert.equal(calls.length, 2);
});

test("a failed attempt does not start the cooldown and surfaces a readable error", async () => {
  let fail = true;
  const { context, calls } = await stubbedContext({
    signalNewnym: async () => {
      if (fail) throw new ControlPortError("Tor rejected the ControlPort credentials (Tor replied 515).");
    }
  });
  const options = { now: () => 5_000 };

  const failed = await newIdentityTool.handler({}, context, options);
  assert.equal(failed.isError, true);
  assert.match(text(failed), /515/);

  fail = false;
  assert.equal((await newIdentityTool.handler({}, context, options)).isError, undefined);
  assert.equal(calls.length, 2);
});

test("concurrent calls cannot both reach Tor", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { context, calls } = await stubbedContext({ signalNewnym: () => gate });

  const first = newIdentityTool.handler({}, context);
  const second = await newIdentityTool.handler({}, context);
  assert.equal(second.isError, true);

  release();
  assert.equal((await first).isError, undefined);
  assert.equal(calls.length, 1);
});

test("real wiring: config -> context -> control client -> fake ControlPort", async () => {
  const server = await startControlServer({ methods: "NULL" });
  try {
    const config = loadConfig({ TOR_CONTROL_PORT: `127.0.0.1:${server.port}` });
    const context = createContext(config, { auditLog: () => {} });
    assert.equal(context.control.enabled, true);

    const result = await newIdentityTool.handler({}, context);
    assert.equal(result.isError, undefined, text(result));
    assert.deepEqual(server.received, ["PROTOCOLINFO 1", "AUTHENTICATE", "SIGNAL NEWNYM", "QUIT"]);
  } finally {
    await server.close();
  }
});

test("without TOR_CONTROL_PORT the real wiring never opens a socket", async () => {
  const context = createContext(loadConfig({}), { auditLog: () => {} });
  assert.equal(context.control.enabled, false);
  assert.equal((await newIdentityTool.handler({}, context)).isError, true);
});

test("over MCP: annotations are exposed and neither audit log nor errors leak credentials", async () => {
  const password = "hunter2-control-password";
  const cookiePath = "/secret/run/tor/control.authcookie";
  const entries = [];
  const server = await startControlServer({ methods: "HASHEDPASSWORD", expectAuth: 'AUTHENTICATE "something-else"' });
  const config = loadConfig({
    TOR_CONTROL_PORT: String(server.port),
    TOR_CONTROL_PASSWORD: password,
    TOR_CONTROL_COOKIE_PATH: cookiePath
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer({ config, auditLog: (entry) => entries.push(entry) }).connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);

  try {
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === "new_identity");
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    });

    const result = await client.callTool({ name: "new_identity", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(text(result), /515/);
    assert.deepEqual(entries, [{ tool: "new_identity" }]);

    const everything = JSON.stringify([result, entries]);
    for (const secret of [password, cookiePath, "authcookie"]) {
      assert.ok(!everything.includes(secret), `leaked ${secret}`);
    }
  } finally {
    await client.close();
    await server.close();
  }
});
