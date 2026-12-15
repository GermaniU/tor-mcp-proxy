import assert from "node:assert/strict";
import test from "node:test";
import { htmlToMarkdown } from "../../lib/shared/html/markdown.js";

const BASE = "https://news.example/a/b";

test("news page: keeps <main>, drops nav/header/footer/aside/form/svg/script/style/noscript", () => {
  const html =
    "<html><head><title>T</title><style>.x{}</style></head><body>" +
    '<header><a href="/">Home</a></header><nav><ul><li><a href="/a">A</a></li></ul></nav>' +
    "<main><h1>Headline &amp; more</h1>" +
    '<p>First <strong>bold</strong> and <em>emph</em> with <a href="/story?id=1&amp;x=2">a link</a>.</p>' +
    "<aside>Related</aside><form><input></form><svg><text>icon</text></svg>" +
    "<script>evil()</script><noscript>enable js</noscript>" +
    "<p>Second paragraph.</p></main><footer>© 2026</footer></body></html>";

  assert.equal(
    htmlToMarkdown(html, BASE),
    "# Headline & more\n\nFirst **bold** and _emph_ with [a link](https://news.example/story?id=1&x=2).\n\nSecond paragraph."
  );
});

test("content selection: main, then every outermost article, then body, then the whole document", () => {
  const body = "<p>outside</p>";
  assert.equal(htmlToMarkdown(`<body>${body}<main><p>in main</p></main><article><p>art</p></article></body>`, BASE), "in main");
  assert.equal(
    htmlToMarkdown(`<body>${body}<article><p>one</p><article><p>inner</p></article></article><article><p>two</p></article></body>`, BASE),
    "one\n\ninner\n\ntwo"
  );
  assert.equal(htmlToMarkdown(`<body><nav>menu</nav>${body}</body>`, BASE), "outside");
  assert.equal(htmlToMarkdown("<p>fragment</p><nav>menu</nav>", BASE), "fragment");
});

test("an empty <main> falls back to the next candidate instead of returning nothing", () => {
  assert.equal(htmlToMarkdown('<body><p>real</p><main id="root"></main></body>', BASE), "real");
});

test("documentation: headings, inline code, fenced code, nested lists, quotes", () => {
  const html =
    "<body><h2>Install</h2><p>Run <code>npm i</code>:</p>" +
    '<pre><code class="language-bash">npm install foo\nnpm test &lt;x&gt;\n</code></pre>' +
    "<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>" +
    "<ol><li>first</li><li>second<ol><li>deep</li></ol></li></ol>" +
    "<blockquote><p>quote</p><p>more</p></blockquote><hr></body>";

  assert.equal(
    htmlToMarkdown(html, BASE),
    "## Install\n\nRun `npm i`:\n\n```bash\nnpm install foo\nnpm test <x>\n```\n\n" +
      "- one\n  - nested\n- two\n\n" +
      "1. first\n2. second\n   1. deep\n\n" +
      "> quote\n>\n> more\n\n---"
  );
});

test("heading levels h1 to h6", () => {
  const html = [1, 2, 3, 4, 5, 6].map((n) => `<h${n}>H${n}</h${n}>`).join("");
  assert.equal(htmlToMarkdown(html, BASE), "# H1\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6");
});

test("code fences grow past backticks inside the code, and inline code survives backticks", () => {
  assert.equal(htmlToMarkdown("<pre>a ``` b</pre>", BASE), "````\na ``` b\n````");
  assert.equal(htmlToMarkdown("<p><code>a`b</code></p>", BASE), "`` a`b ``");
});

test("tables become GFM tables, escaping pipes and padding short rows", () => {
  const html =
    "<table><thead><tr><th>Name</th><th>Qty</th></tr></thead><tbody>" +
    "<tr><td>Apple</td><td>3</td></tr><tr><td>Pipe | x</td></tr></tbody></table>";
  assert.equal(htmlToMarkdown(html, BASE), "| Name | Qty |\n| --- | --- |\n| Apple | 3 |\n| Pipe \\| x |  |");
});

test("relative links and images resolve against the final URL, not the requested one", () => {
  const finalUrl = "https://final.example/docs/guide/";
  const html =
    '<p><a href="../x">up</a> <a href="sub/y">down</a> <a href="//cdn.example/z">cdn</a> ' +
    '<img alt="Logo" src="/img/l.png"> <a href="mailto:a@b.example">mail</a></p>';
  assert.equal(
    htmlToMarkdown(html, finalUrl),
    "[up](https://final.example/docs/x) [down](https://final.example/docs/guide/sub/y) [cdn](https://cdn.example/z) " +
      "![Logo](https://final.example/img/l.png) [mail](mailto:a@b.example)"
  );
  assert.equal(htmlToMarkdown('<a href="/p">x</a>', "https://other.example/"), "[x](https://other.example/p)");
});

test(".onion pages resolve links against the onion host", () => {
  const base = "http://exampleexampleexample.onion/dir/page";
  assert.equal(htmlToMarkdown('<a href="/a b(c)">x</a>', base), "[x](http://exampleexampleexample.onion/a%20b%28c%29)");
});

test("javascript:, data:, empty and fragment-only hrefs are emitted as plain text", () => {
  const html =
    '<p><a href="javascript:alert(1)">click</a> <a href="data:text/html,x">d</a> <a href="">e</a> ' +
    '<a href="  ">f</a> <a href="#top">g</a> <a>h</a> <img alt="alt" src="data:image/png;base64,AAA"> <img src="/no-alt.png"></p>';
  assert.equal(htmlToMarkdown(html, BASE), "click d e f g h alt");
});

test("links without text are dropped; links wrapping blocks are flattened to one line", () => {
  assert.equal(htmlToMarkdown('<p>a<a href="/icon"><svg></svg></a>b</p>', BASE), "ab");
  assert.equal(
    htmlToMarkdown('<a href="/card"><h3>Title</h3><p>Desc</p></a>', BASE),
    "[Title Desc](https://news.example/card)"
  );
});

test("entities are decoded and never more than two consecutive newlines", () => {
  const html = "<p>&lt;tag&gt; &#169; &amp;amp; a&nbsp;b</p><br><br><br><br><div></div><div> </div><p>x<br><br><br><br>y</p>";
  const markdown = htmlToMarkdown(html, BASE);
  assert.equal(markdown, "<tag> © &amp; a b\n\nx\n\ny");
  assert.doesNotMatch(markdown, /\n{3,}/);
});

test("malformed HTML: implied end tags, misnested formatting, unclosed elements", () => {
  const html = "<p>one<p>two<ul><li>a<li>b</ul><b>unclosed <i>x</b> tail</i><div><span>nested";
  assert.equal(htmlToMarkdown(html, BASE), "one\n\ntwo\n\n- a\n- b\n\n**unclosed _x_** tail\n\nnested");
});

test("malformed HTML: an unterminated tag keeps the rest as text; comments and doctype vanish", () => {
  assert.equal(htmlToMarkdown('<!doctype html><!-- hidden --><p>ok</p><a href="x', BASE), 'ok\n\n<a href="x');
});

test("script and style contents never leak, even with fake closing tags in strings", () => {
  const html = "<p>a</p><script>var s = '</p><p>leak</p>'; </script><style>p{}</style><p>b</p>";
  assert.equal(htmlToMarkdown(html, BASE), "a\n\nb");
});

test("empty and whitespace-only input", () => {
  assert.equal(htmlToMarkdown("", BASE), "");
  assert.equal(htmlToMarkdown("  \n ", BASE), "");
});

test("conversion is linear on pathological input", () => {
  const inputs = [
    "<a href='x'>".repeat(100_000),
    "<a ".repeat(100_000),
    "<p>".repeat(100_000),
    "<x \"".repeat(50_000),
    "<div>".repeat(100_000),
    "<ul><li>".repeat(50_000),
    "<blockquote>".repeat(50_000) + "text",
    "<b>".repeat(100_000) + "</i>".repeat(100_000),
    "<table><tr><td>".repeat(30_000)
  ];
  for (const html of inputs) {
    const start = performance.now();
    htmlToMarkdown(html, BASE);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1_500, `${html.slice(0, 16)}… took ${elapsed.toFixed(0)} ms`);
  }
});
