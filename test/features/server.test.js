// End-to-end through the MCP protocol (in-memory transport, no Tor needed):
// tool registration, input validation and the offline tools.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../lib/app/server.js";

let client;

before(async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverTransport);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
});

after(() => client.close());

const call = (name, args) => client.callTool({ name, arguments: args });
const text = (result) => result.content[0].text;

test("all tools are registered", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "check_exit_ip",
    "download_file",
    "extract_links",
    "fetch_page",
    "new_identity",
    "page_metadata",
    "search_onion",
    "server_status"
  ]);
});

const ANNOTATIONS = {
  fetch_page: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  check_exit_ip: { readOnlyHint: true, openWorldHint: true, idempotentHint: false },
  search_onion: { readOnlyHint: true, openWorldHint: true, idempotentHint: false },
  download_file: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  extract_links: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  page_metadata: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  server_status: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  new_identity: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
};

test("every tool declares honest MCP annotations (tools/list)", async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, Object.keys(ANNOTATIONS).length);
  for (const tool of tools) {
    assert.deepEqual(tool.annotations, ANNOTATIONS[tool.name], `annotations of ${tool.name}`);
  }
});

test("fetch_page refuses private destinations before touching the network", async () => {
  const result = await call("fetch_page", { url: "http://127.0.0.1:9050/" });
  assert.equal(result.isError, true);
  assert.match(text(result), /public address/);
});

test("fetch_page reports schema errors clearly", async () => {
  const result = await call("fetch_page", { url: "https://example.com", method: "POST" });
  assert.equal(result.isError, true);
  assert.match(text(result), /body/);
});

test("fetch_page advertises format in its input schema and rejects raw with a conflicting format", async () => {
  const { tools } = await client.listTools();
  const fetchPage = tools.find((tool) => tool.name === "fetch_page");
  assert.deepEqual(fetchPage.inputSchema.properties.format.enum, ["text", "markdown", "html"]);

  const result = await call("fetch_page", { url: "https://example.com", raw: true, format: "markdown" });
  assert.equal(result.isError, true);
  assert.match(text(result), /format/);
});

test("download_file rejects unsafe paths before touching the network", async () => {
  const result = await call("download_file", { url: "https://example.com/a.pdf", output_path: "../../.bashrc" });
  assert.equal(result.isError, true);
  assert.match(text(result), /Invalid output_path/);
});

test("extract_links groups links by host", async () => {
  const html = '<a href="https://a.example/1">One</a><a href="https://a.example/2">Two</a><a href="/rel">Rel</a>';
  const result = await call("extract_links", { html, filter_onion: false, base_url: "https://b.example/" });
  assert.equal(
    text(result),
    "Found 3 links across 2 hosts:\n\n" +
      "a.example (2 links):\n  1. One — https://a.example/1\n  2. Two — https://a.example/2\n\n" +
      "b.example (1 link):\n  1. Rel — https://b.example/rel"
  );
});

test("page_metadata summarises a page", async () => {
  const result = await call("page_metadata", { html: "<title>Hi</title><h1>Head</h1>", url: "https://example.com/" });
  assert.match(text(result), /Title: Hi/);
  assert.match(text(result), /H1 \(1\): Head/);
});

// check_exit_ip through the real protocol, with a fake web client (no Tor, no
// network): the SDK validates structuredContent against the outputSchema.
async function clientWithExitIp(payload) {
  const web = {
    run: async (attempt) => (await attempt({})).result,
    fetch: async () => ({ response: new Response(JSON.stringify(payload), { status: 200 }) }),
    readText: (response) => response.text()
  };
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer({ web }).connect(serverTransport);
  const exitClient = new Client({ name: "test", version: "0.0.0" });
  await exitClient.connect(clientTransport);
  return exitClient;
}

test("check_exit_ip exposes an outputSchema and returns structuredContent", async () => {
  const exitClient = await clientWithExitIp({ IsTor: true, IP: "185.220.101.20" });
  try {
    const { tools } = await exitClient.listTools();
    const tool = tools.find((candidate) => candidate.name === "check_exit_ip");
    assert.deepEqual(Object.keys(tool.outputSchema.properties).sort(), ["ip", "is_tor"]);

    const result = await exitClient.callTool({ name: "check_exit_ip", arguments: {} });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { ip: "185.220.101.20", is_tor: true });
    assert.equal(text(result), "Exit IP: 185.220.101.20 (Tor confirmed)");
  } finally {
    await exitClient.close();
  }
});

test("check_exit_ip over the protocol reports isError when not exiting through Tor", async () => {
  const exitClient = await clientWithExitIp({ IsTor: false, IP: "198.51.100.9" });
  try {
    const result = await exitClient.callTool({ name: "check_exit_ip", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(text(result), /NOT exiting through Tor/);
  } finally {
    await exitClient.close();
  }
});
