// Tor control-protocol client, tested against a fake ControlPort (no Tor).
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ControlPortError, signalNewnym } from "../../lib/shared/net/control.js";
import { closedPort, startControlServer } from "../support.js";

const COOKIE = Buffer.from("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff", "hex");
const COOKIE_HEX = COOKIE.toString("hex");
const PASSWORD = 'pa"ss\\word-s3cret';

async function withCookieFile(run) {
  const directory = await mkdtemp(join(tmpdir(), "tor-control-test-"));
  const cookiePath = join(directory, "control.authcookie");
  await writeFile(cookiePath, COOKIE);
  try {
    return await run(cookiePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Fails with a ControlPortError whose message must leak no credential material.
async function rejection(options, secrets = []) {
  const error = await signalNewnym({ host: "127.0.0.1", ...options }).then(
    () => assert.fail("expected signalNewnym to fail"),
    (caught) => caught
  );
  assert.ok(error instanceof ControlPortError, `unexpected error type: ${error}`);
  for (const secret of [PASSWORD, COOKIE_HEX, ...secrets]) {
    assert.ok(!error.message.includes(secret), `error message leaked ${secret}`);
  }
  return error;
}

test("authenticates with the cookie named by PROTOCOLINFO, then NEWNYM and QUIT", async () => {
  await withCookieFile(async (cookiePath) => {
    const server = await startControlServer({ cookieFile: cookiePath, expectAuth: `AUTHENTICATE ${COOKIE_HEX}` });
    try {
      await signalNewnym({ host: "127.0.0.1", port: server.port });
      assert.deepEqual(server.received, ["PROTOCOLINFO 1", `AUTHENTICATE ${COOKIE_HEX}`, "SIGNAL NEWNYM", "QUIT"]);
    } finally {
      await server.close();
    }
  });
});

test("TOR_CONTROL_COOKIE_PATH overrides the cookie file advertised by Tor", async () => {
  await withCookieFile(async (cookiePath) => {
    const server = await startControlServer({ cookieFile: "/nonexistent/control.authcookie", expectAuth: `AUTHENTICATE ${COOKIE_HEX}` });
    try {
      await signalNewnym({ host: "127.0.0.1", port: server.port, cookiePath });
      assert.equal(server.received.at(-2), "SIGNAL NEWNYM");
    } finally {
      await server.close();
    }
  });
});

test("authenticates with a quoted, escaped password", async () => {
  const server = await startControlServer({ methods: "HASHEDPASSWORD", expectAuth: 'AUTHENTICATE "pa\\"ss\\\\word-s3cret"' });
  try {
    await signalNewnym({ host: "127.0.0.1", port: server.port, password: PASSWORD });
    assert.deepEqual(server.received.slice(1), ['AUTHENTICATE "pa\\"ss\\\\word-s3cret"', "SIGNAL NEWNYM", "QUIT"]);
  } finally {
    await server.close();
  }
});

test("sends a bare AUTHENTICATE when Tor allows the NULL method", async () => {
  const server = await startControlServer({ methods: "NULL", expectAuth: "AUTHENTICATE" });
  try {
    await signalNewnym({ host: "127.0.0.1", port: server.port });
    assert.equal(server.received[1], "AUTHENTICATE");
  } finally {
    await server.close();
  }
});

test("a wrong credential (515) is reported without echoing it", async () => {
  const server = await startControlServer({ methods: "HASHEDPASSWORD", expectAuth: 'AUTHENTICATE "other"' });
  try {
    const error = await rejection({ port: server.port, password: PASSWORD });
    assert.match(error.message, /515/);
    assert.match(error.message, /TOR_CONTROL_PASSWORD/);
    assert.ok(!server.received.includes("SIGNAL NEWNYM"), "must not signal after a failed login");
  } finally {
    await server.close();
  }
});

test("a rejected signal (552) is returned with its code", async () => {
  await withCookieFile(async (cookiePath) => {
    const server = await startControlServer({ cookieFile: cookiePath, signalReply: "552 Unrecognized signal" });
    try {
      const error = await rejection({ port: server.port }, [cookiePath]);
      assert.match(error.message, /552/);
    } finally {
      await server.close();
    }
  });
});

test("Tor offering only unsupported methods (SAFECOOKIE) is explained", async () => {
  const server = await startControlServer({ methods: "SAFECOOKIE" });
  try {
    const error = await rejection({ port: server.port });
    assert.match(error.message, /SAFECOOKIE/);
    assert.match(error.message, /CookieAuthentication|HashedControlPassword/);
  } finally {
    await server.close();
  }
});

test("a password is required when Tor only offers HASHEDPASSWORD", async () => {
  const server = await startControlServer({ methods: "HASHEDPASSWORD" });
  try {
    const error = await rejection({ port: server.port });
    assert.match(error.message, /TOR_CONTROL_PASSWORD/);
  } finally {
    await server.close();
  }
});

test("an unreadable or malformed cookie file gives an error without its path", async () => {
  const missing = "/nonexistent-dir-xyz/control.authcookie";
  const server = await startControlServer({ cookieFile: missing });
  try {
    const error = await rejection({ port: server.port }, [missing]);
    assert.match(error.message, /cookie/i);

    await withCookieFile(async (cookiePath) => {
      await writeFile(cookiePath, "too short");
      const shortError = await rejection({ port: server.port, cookiePath }, [cookiePath]);
      assert.match(shortError.message, /cookie/i);
    });
  } finally {
    await server.close();
  }
});

test("a password with line breaks is refused before connecting", async () => {
  const server = await startControlServer({ methods: "HASHEDPASSWORD" });
  try {
    await rejection({ port: server.port, password: "a\r\nSIGNAL SHUTDOWN" });
    assert.deepEqual(server.received, []);
  } finally {
    await server.close();
  }
});

test("connection refused is reported readably", async () => {
  const error = await rejection({ port: await closedPort() });
  assert.match(error.message, /ControlPort/);
  assert.match(error.message, /refused|ControlPort 9051/i);
});

test("a ControlPort that never answers times out within the bound", async () => {
  const server = await startControlServer({ silent: true });
  try {
    const started = performance.now();
    const error = await rejection({ port: server.port, timeoutMs: 150 });
    assert.match(error.message, /did not answer/);
    assert.ok(performance.now() - started < 2_000);
  } finally {
    await server.close();
  }
});

test("the timeout is clamped to 5 seconds", async () => {
  const server = await startControlServer({ silent: true });
  const realSetTimeout = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (callback, delay, ...rest) => {
    delays.push(delay);
    return realSetTimeout(callback, Math.min(delay, 50), ...rest);
  };
  try {
    await rejection({ port: server.port, timeoutMs: 600_000 });
    assert.ok(delays.includes(5_000), `delays: ${delays}`);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    await server.close();
  }
});
