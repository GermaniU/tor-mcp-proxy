// The network tools end to end, with the production wiring but circuits that
// talk to a local HTTP server instead of Tor.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { checkExitIp } from "../../lib/features/check-exit-ip/index.js";
import { downloadFile } from "../../lib/features/download-file/index.js";
import { fetchPage } from "../../lib/features/fetch-page/index.js";
import { htmlToText } from "../../lib/shared/html/text.js";
import { MAX_OUTPUT_CHARACTERS } from "../../lib/shared/mcp/results.js";
import { searchOnion } from "../../lib/features/search-onion/index.js";
import { createTestContext, redirect, sendJson, startServer } from "../support.js";

// A documentation page served after a redirect: relative links must resolve
// against /md/docs/page, not against the requested /md/start.
const MD_PAGE =
  "<html><head><title>Docs</title></head><body><nav><a href='/menu'>Menu</a></nav>" +
  "<main><h1>Guide</h1><p>See <a href='../other'>other</a> and <a href='javascript:void(0)'>nothing</a>.</p>" +
  "<img alt='Logo' src='/logo.png'><pre><code class='language-js'>const a = 1;</code></pre></main>" +
  "<footer>bye</footer></body></html>";

let server;
let hits = new Map();

before(async () => {
  server = await startServer((request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    hits.set(path, (hits.get(path) ?? 0) + 1);

    switch (path) {
      case "/page":
        response.writeHead(200, { "content-type": "text/html" });
        return response.end("<h1>Hello</h1><script>evil()</script><p>World</p>");
      case "/flaky":
        // Blocked twice, then OK: simulates a flagged exit node.
        if (hits.get(path) <= 2) return response.writeHead(403).end();
        response.writeHead(200, { "content-type": "text/plain" });
        return response.end("finally");
      case "/always-blocked":
        return response.writeHead(403).end();
      case "/login":
        return redirect(response, 303, "/me", { "set-cookie": "sid=abc; Path=/" });
      case "/me":
        response.writeHead(200, { "content-type": "text/plain" });
        return response.end(`cookie=${request.headers.cookie ?? "none"} method=${request.method}`);
      case "/image":
        response.writeHead(200, { "content-type": "image/png" });
        return response.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      case "/big.pdf":
        response.writeHead(200, { "content-type": "application/pdf" });
        return response.end(Buffer.alloc(4_096));
      case "/tor-ok":
        return sendJson(response, 200, { IsTor: true, IP: "185.220.101.20" });
      case "/tor-not":
        return sendJson(response, 200, { IsTor: false, IP: "198.51.100.9" });
      case "/tor-bad-json":
        response.writeHead(200, { "content-type": "application/json" });
        return response.end("not json");
      case "/tor-bad-shape":
        return sendJson(response, 200, { IsTor: "yes", IP: "nope" });
      case "/tor-flaky":
        if (hits.get(path) <= 2) return response.writeHead(403).end();
        return sendJson(response, 200, { IsTor: true, IP: "185.220.101.20" });
      case "/search":
        response.writeHead(200, { "content-type": "text/html" });
        return response.end(
          `<h2 class="result__title"><a href="https://a.example/">A</a></h2><a class="result__snippet">q=${new URLSearchParams(request.bodyText).get("q")}</a>`
        );
      case "/md/start":
        return redirect(response, 302, "/md/docs/page");
      case "/md/docs/page":
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return response.end(MD_PAGE);
      case "/md/login":
        return redirect(response, 303, "/md/me", { "set-cookie": "sid=md; Path=/" });
      case "/md/me":
        response.writeHead(200, { "content-type": "text/html" });
        return response.end(`<nav>menu</nav><main><h1>Me</h1><p>cookie=${request.headers.cookie ?? "none"}</p></main>`);
      case "/md/huge":
        response.writeHead(200, { "content-type": "text/html" });
        return response.end(`<main>${"<p>lorem ipsum dolor sit amet</p>".repeat(5_000)}</main>`);
      case "/md/json":
        response.writeHead(200, { "content-type": "application/json" });
        return response.end('{\n  "a": [1,   2]\n}');
      default:
        response.writeHead(404).end();
    }
  });
});

after(() => server.close());

const text = (result) => result.content[0].text;

test("fetch_page returns readable text", async () => {
  const { context } = await createTestContext();
  const result = await fetchPage({ url: server.url("/page") }, context);
  assert.equal(text(result), "Hello\n\nWorld");
});

test("fetch_page defaults to text and format text/raw keep the exact previous output", async () => {
  const { context } = await createTestContext();
  const expected = htmlToText(MD_PAGE);

  assert.equal(text(await fetchPage({ url: server.url("/md/docs/page") }, context)), expected);
  assert.equal(text(await fetchPage({ url: server.url("/md/docs/page"), format: "text" }, context)), expected);
  assert.equal(text(await fetchPage({ url: server.url("/md/docs/page"), raw: true }, context)), MD_PAGE);
  assert.equal(text(await fetchPage({ url: server.url("/md/docs/page"), format: "html" }, context)), MD_PAGE);
  assert.equal(text(await fetchPage({ url: server.url("/md/docs/page"), raw: true, format: "html" }, context)), MD_PAGE);
});

test("fetch_page format markdown returns the main content with links resolved against the final URL", async () => {
  const { context } = await createTestContext();
  const result = await fetchPage({ url: server.url("/md/start"), format: "markdown" }, context);
  const origin = `http://127.0.0.1:${server.port}`;

  assert.equal(
    text(result),
    `# Guide\n\nSee [other](${origin}/md/other) and nothing.\n\n![Logo](${origin}/logo.png)\n\n\`\`\`js\nconst a = 1;\n\`\`\``
  );
  assert.notEqual(result.isError, true);
});

test("fetch_page format markdown works inside sessions (cookies, redirects)", async () => {
  const { context } = await createTestContext();
  const login = await fetchPage(
    { url: server.url("/md/login"), method: "POST", body: "u=1", content_type: "application/x-www-form-urlencoded", session_id: "md", format: "markdown" },
    context
  );
  assert.equal(text(login), "# Me\n\ncookie=sid=md");

  const anonymous = await fetchPage({ url: server.url("/md/me"), format: "markdown" }, context);
  assert.equal(text(anonymous), "# Me\n\ncookie=none");
});

test("fetch_page format markdown leaves non-HTML text (JSON) untouched", async () => {
  const { context } = await createTestContext();
  const result = await fetchPage({ url: server.url("/md/json"), format: "markdown" }, context);
  assert.equal(text(result), '{\n  "a": [1,   2]\n}');
});

test("fetch_page format markdown respects the output cap and the response byte limit", async () => {
  const { context } = await createTestContext();
  const huge = await fetchPage({ url: server.url("/md/huge"), format: "markdown" }, context);
  assert.equal(text(huge).length, MAX_OUTPUT_CHARACTERS);

  const { context: small } = await createTestContext({ env: { TOR_MAX_RESPONSE_BYTES: "1024" } });
  const tooBig = await fetchPage({ url: server.url("/md/huge"), format: "markdown" }, small);
  assert.equal(tooBig.isError, true);
  assert.match(text(tooBig), /1,024 byte limit|exceeds/);
});

test("fetch_page format markdown still reports HTTP errors and binary content", async () => {
  const { context } = await createTestContext();
  const blocked = await fetchPage({ url: server.url("/always-blocked"), format: "markdown" }, context);
  assert.match(text(blocked), /HTTP 403/);
  const binary = await fetchPage({ url: server.url("/image"), format: "markdown" }, context);
  assert.match(text(binary), /non-text content type/);
});

test("fetch_page retries a blocked response on new circuits", async () => {
  hits = new Map();
  const { context, circuitsCreated } = await createTestContext();
  const result = await fetchPage({ url: server.url("/flaky"), raw: true }, context);
  assert.equal(text(result), "finally");
  assert.equal(circuitsCreated(), 3);
});

test("fetch_page gives up after the retry budget", async () => {
  const { context } = await createTestContext();
  const result = await fetchPage({ url: server.url("/always-blocked") }, context);
  assert.equal(result.isError, true);
  assert.match(text(result), /HTTP 403.*after 3 attempts/);
});

test("fetch_page sessions keep cookies across calls and follow POST->GET", async () => {
  const { context } = await createTestContext();
  const login = await fetchPage(
    { url: server.url("/login"), method: "POST", body: "u=1", content_type: "application/x-www-form-urlencoded", session_id: "s" },
    context
  );
  assert.equal(text(login), "cookie=sid=abc method=GET");

  const later = await fetchPage({ url: server.url("/me"), session_id: "s" }, context);
  assert.equal(text(later), "cookie=sid=abc method=GET");

  const otherSession = await fetchPage({ url: server.url("/me"), session_id: "other" }, context);
  assert.equal(text(otherSession), "cookie=none method=GET");
});

test("fetch_page rejects binary content", async () => {
  const { context } = await createTestContext();
  const result = await fetchPage({ url: server.url("/image") }, context);
  assert.match(text(result), /non-text content type \(image\/png\)/);
});

test("download_file saves allowed files and enforces the size limit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tor-mcp-dl-"));
  const { context } = await createTestContext({ downloadsDirectory: directory });

  const saved = await downloadFile({ url: server.url("/image"), output_path: "img/logo.png" }, context);
  assert.match(text(saved), /Downloaded 4 bytes to img\/logo.png/);
  assert.deepEqual([...(await readFile(join(directory, "img/logo.png")))], [0x89, 0x50, 0x4e, 0x47]);

  const again = await downloadFile({ url: server.url("/image"), output_path: "img/logo.png" }, context);
  assert.match(text(again), /already exists/);

  const tooBig = await downloadFile({ url: server.url("/big.pdf"), output_path: "big.pdf" }, context);
  assert.match(text(tooBig), /exceeds the 1,024 byte limit/);

  const html = await downloadFile({ url: server.url("/page"), output_path: "page.html" }, context);
  assert.match(text(html), /not allowed/);
});

test("check_exit_ip confirms Tor and returns structured output", async () => {
  const { context } = await createTestContext();
  const result = await checkExitIp({}, context, { endpoint: server.url("/tor-ok") });
  assert.equal(text(result), "Exit IP: 185.220.101.20 (Tor confirmed)");
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, { ip: "185.220.101.20", is_tor: true });
});

test("check_exit_ip fails closed when the traffic does NOT exit through Tor", async () => {
  const { context } = await createTestContext();
  const result = await checkExitIp({}, context, { endpoint: server.url("/tor-not") });
  assert.equal(result.isError, true);
  assert.match(text(result), /NOT exiting through Tor/);
  assert.equal(result.structuredContent, undefined);
});

test("check_exit_ip keeps reporting invalid or malformed responses", async () => {
  const { context } = await createTestContext();
  const badJson = await checkExitIp({}, context, { endpoint: server.url("/tor-bad-json") });
  assert.equal(badJson.isError, true);
  assert.match(text(badJson), /invalid JSON/);

  const badShape = await checkExitIp({}, context, { endpoint: server.url("/tor-bad-shape") });
  assert.equal(badShape.isError, true);
  assert.match(text(badShape), /invalid response/);
});

test("check_exit_ip retries blocked statuses on a fresh circuit", async () => {
  const { context, circuitsCreated } = await createTestContext();
  const result = await checkExitIp({}, context, { endpoint: server.url("/tor-flaky") });
  assert.equal(text(result), "Exit IP: 185.220.101.20 (Tor confirmed)");
  assert.equal(circuitsCreated(), 3);
});

test("search_onion posts the query and formats results", async () => {
  const { context } = await createTestContext();
  const result = await searchOnion({ query: "tor & más" }, context, { endpoint: server.url("/search") });
  assert.equal(text(result), "Found 1 result(s) via DuckDuckGo (.onion):\n\n1. A\n   https://a.example/\n   q=tor & más");
});
