import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig, parseBoolean, parseBoundedInt } from "../../lib/app/config.js";

test("parseBoundedInt falls back on missing/invalid input and clamps to bounds", () => {
  assert.equal(parseBoundedInt(undefined, 5), 5);
  assert.equal(parseBoundedInt("", 5), 5);
  assert.equal(parseBoundedInt("abc", 5), 5);
  assert.equal(parseBoundedInt("10", 5, { min: 0, max: 8 }), 8);
  assert.equal(parseBoundedInt("-3", 5, { min: 0, max: 8 }), 0);
  assert.equal(parseBoundedInt("7", 5, { min: 0, max: 8 }), 7);
});

test("parseBoolean understands common false spellings", () => {
  assert.equal(parseBoolean(undefined, true), true);
  for (const value of ["false", "FALSE", "0", "no", "off"]) assert.equal(parseBoolean(value, true), false);
  for (const value of ["true", "1", "yes"]) assert.equal(parseBoolean(value, false), true);
});

test("defaults are privacy-preserving", () => {
  const config = loadConfig({});
  assert.equal(config.localDnsCheck, false, "no local DNS lookups by default (prevents DNS leaks)");
  assert.equal(config.rotateIdentity, true);
  assert.equal(config.logPath, "");
  assert.match(config.userAgent, /Firefox/);
  assert.equal(config.socksUrl, "socks5://127.0.0.1:9050");
});

test("download directory and limits are configurable", () => {
  const config = loadConfig({ TOR_DOWNLOAD_DIR: "/tmp/x", TOR_MAX_DOWNLOAD_BYTES: "2048", TOR_LOCAL_DNS_CHECK: "true" });
  assert.equal(config.downloadDir, "/tmp/x");
  assert.equal(config.maxDownloadBytes, 2048);
  assert.equal(config.localDnsCheck, true);
});

test("ControlPort is disabled by default and credentials are optional", () => {
  assert.equal(loadConfig({}).control, null);
  assert.equal(loadConfig({ TOR_CONTROL_PORT: "" }).control, null);
  assert.equal(loadConfig({ TOR_CONTROL_PORT: "   " }).control, null);
});

test("TOR_CONTROL_PORT accepts `port` and `host:port`, defaulting to 127.0.0.1", () => {
  assert.deepEqual(loadConfig({ TOR_CONTROL_PORT: "9051" }).control, {
    host: "127.0.0.1",
    port: 9051,
    password: "",
    cookiePath: ""
  });
  assert.deepEqual(loadConfig({ TOR_CONTROL_PORT: "localhost:9151", TOR_CONTROL_PASSWORD: "pw", TOR_CONTROL_COOKIE_PATH: "/run/tor/c" }).control, {
    host: "localhost",
    port: 9151,
    password: "pw",
    cookiePath: "/run/tor/c"
  });
  assert.equal(loadConfig({ TOR_CONTROL_PORT: "127.0.0.5:9051" }).control.host, "127.0.0.5");
  assert.equal(loadConfig({ TOR_CONTROL_PORT: "[::1]:9051" }).control.host, "::1");
});

test("a non-loopback ControlPort host is rejected when the config loads", () => {
  for (const value of ["10.0.0.5:9051", "192.168.1.2:9051", "example.com:9051", "0.0.0.0:9051", "127.0.0.1.evil.com:9051", "[::]:9051", "[2001:db8::1]:9051", "128.0.0.1:9051"]) {
    assert.throws(() => loadConfig({ TOR_CONTROL_PORT: value, TOR_CONTROL_PASSWORD: "topsecret" }), /loopback/, value);
  }
});

test("a malformed TOR_CONTROL_PORT is rejected without echoing credentials", () => {
  for (const value of ["abc", "0", "70000", "host:", ":9051", "::1:9051", "a:b:9051"]) {
    assert.throws(() => loadConfig({ TOR_CONTROL_PORT: value, TOR_CONTROL_PASSWORD: "topsecret" }), (error) => {
      assert.match(error.message, /TOR_CONTROL_PORT/);
      assert.ok(!error.message.includes("topsecret"));
      return true;
    }, value);
  }
});
