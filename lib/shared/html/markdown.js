// HTML -> Markdown for the *main content* of a page. Like text.js it is a
// tolerant, linear-time "good enough" converter for LLM consumption, not a
// spec-compliant HTML parser: no dependencies, and hostile input (thousands of
// unclosed or deeply nested tags) cannot make it quadratic or overflow the stack.
import { attribute, resolveUrl } from "./elements.js";
import { decodeHtmlEntities, findTagEnd } from "./text.js";

// Elements nested deeper than this are flattened into their parent.
const MAX_DEPTH = 100;

// Never rendered: page chrome, executable content and non-content containers.
const DROPPED = new Set("script style noscript nav header footer aside form svg head template title".split(" "));

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));

const BLOCKS = new Set(
  ("address article blockquote body center dd details dir div dl dt fieldset figcaption figure " +
    "h1 h2 h3 h4 h5 h6 hr html li main menu ol p pre section summary table tbody td tfoot th thead tr ul").split(" ")
);

// A new <p> is implied when one of these starts while a <p> is open.
const CLOSES_PARAGRAPH = new Set(
  ("address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul").split(" ")
);

// Opening `tag` implicitly closes the nearest open `closes` element, unless a
// `scope` element is met first (a nested list's <li> must not close the outer one).
const IMPLIED_END = {
  li: { closes: ["li"], scope: ["ul", "ol"] },
  dt: { closes: ["dt", "dd"], scope: ["dl"] },
  dd: { closes: ["dt", "dd"], scope: ["dl"] },
  tr: { closes: ["tr"], scope: ["table"] },
  td: { closes: ["td", "th"], scope: ["tr", "table"] },
  th: { closes: ["td", "th"], scope: ["tr", "table"] }
};

const TAG_NAME = /[a-z][a-z0-9:-]*/iy;
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

// `baseUrl` is the URL the page was actually served from (after redirects).
export function htmlToMarkdown(html, baseUrl) {
  const root = parse(html);

  const candidates = [
    () => findOutermost(root, "main", true),
    () => findOutermost(root, "article", false),
    () => findOutermost(root, "body", true),
    () => root.children
  ];

  for (const select of candidates) {
    const nodes = select();
    if (nodes.length === 0) continue;
    const markdown = finish(renderChildren(nodes, baseUrl));
    if (markdown) return markdown;
  }
  return "";
}

function finish(markdown) {
  return markdown.replace(/\n{3,}/g, "\n\n").trim();
}

// --- parsing -------------------------------------------------------------

function parse(html) {
  const lower = html.toLowerCase();
  const root = { tag: "#root", attrs: "", children: [] };
  const stack = [root];
  const openCount = new Map();
  let cursor = 0;

  const top = () => stack[stack.length - 1];
  const addText = (text) => {
    if (text) top().children.push(text);
  };
  const popTo = (length) => {
    while (stack.length > length) {
      const node = stack.pop();
      openCount.set(node.tag, openCount.get(node.tag) - 1);
    }
  };

  while (cursor < html.length) {
    const lt = html.indexOf("<", cursor);
    if (lt === -1) {
      addText(html.slice(cursor));
      break;
    }
    addText(html.slice(cursor, lt));

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      cursor = end === -1 ? html.length : end + 3;
      continue;
    }

    const closing = html[lt + 1] === "/";
    TAG_NAME.lastIndex = lt + (closing ? 2 : 1);
    const match = TAG_NAME.exec(html);

    if (!match) {
      if (html[lt + 1] === "!" || html[lt + 1] === "?") {
        const end = findTagEnd(html, lt + 2);
        cursor = end === -1 ? html.length : end + 1;
      } else {
        addText("<");
        cursor = lt + 1;
      }
      continue;
    }

    const name = match[0].toLowerCase();
    const nameEnd = TAG_NAME.lastIndex;
    const end = findTagEnd(html, nameEnd);
    if (end === -1) {
      // No tag end anywhere after this point: the rest is text (keeps the scan linear).
      addText(html.slice(lt));
      break;
    }
    cursor = end + 1;

    if (closing) {
      if ((openCount.get(name) ?? 0) > 0) {
        let index = stack.length - 1;
        while (stack[index].tag !== name) index -= 1;
        popTo(index);
      }
      continue;
    }

    if (name === "script" || name === "style") {
      cursor = skipRawText(html, lower, cursor, name);
      continue;
    }

    closeImpliedElements(stack, name, popTo);

    const node = { tag: name, attrs: html.slice(nameEnd, end), children: [] };
    if (VOID.has(name)) {
      top().children.push(node);
    } else if (stack.length < MAX_DEPTH) {
      top().children.push(node);
      stack.push(node);
      openCount.set(name, (openCount.get(name) ?? 0) + 1);
    }
  }

  return root;
}

function closeImpliedElements(stack, name, popTo) {
  if (CLOSES_PARAGRAPH.has(name) && stack[stack.length - 1].tag === "p") {
    popTo(stack.length - 1);
  }

  const rule = IMPLIED_END[name];
  if (!rule) return;

  for (let index = stack.length - 1; index > 0; index -= 1) {
    const { tag } = stack[index];
    if (rule.closes.includes(tag)) {
      popTo(index);
      return;
    }
    if (rule.scope.includes(tag)) return;
  }
}

// Index just after the end of a <script>/<style> element (contents are never rendered).
function skipRawText(html, lower, start, name) {
  const close = lower.indexOf(`</${name}`, start);
  if (close === -1) return html.length;
  const end = findTagEnd(html, close + 2);
  return end === -1 ? html.length : end + 1;
}

// First `tag` element (or every outermost one) in document order, ignoring dropped subtrees.
function findOutermost(root, tag, firstOnly) {
  const found = [];
  const pending = [...root.children].reverse();

  while (pending.length > 0) {
    const node = pending.pop();
    if (typeof node === "string" || DROPPED.has(node.tag)) continue;
    if (node.tag === tag) {
      found.push(node);
      if (firstOnly) return found;
      continue;
    }
    for (let index = node.children.length - 1; index >= 0; index -= 1) pending.push(node.children[index]);
  }
  return found;
}

// --- rendering: blocks ---------------------------------------------------

// Renders sibling nodes as blocks separated by a blank line ("tight": a newline).
function renderChildren(children, base, tight = false) {
  const blocks = [];
  let inline = "";

  const flush = () => {
    const text = tidyInline(inline);
    if (text) blocks.push(text);
    inline = "";
  };

  for (const child of children) {
    if (typeof child === "string") {
      inline += plainText(child);
    } else if (DROPPED.has(child.tag)) {
      continue;
    } else if (BLOCKS.has(child.tag)) {
      flush();
      const block = renderBlock(child, base);
      if (block) blocks.push(block);
    } else {
      inline += renderInline(child, base);
    }
  }
  flush();

  return blocks.join(tight ? "\n" : "\n\n");
}

function renderBlock(node, base) {
  const heading = /^h([1-6])$/.exec(node.tag);
  if (heading) {
    const title = oneLine(inlineChildren(node, base));
    return title ? `${"#".repeat(Number(heading[1]))} ${title}` : "";
  }

  switch (node.tag) {
    case "ul":
    case "ol":
      return renderList(node, base);
    case "pre":
      return renderCodeBlock(node);
    case "blockquote":
      return quote(renderChildren(node.children, base));
    case "table":
      return renderTable(node, base);
    case "hr":
      return "---";
    default:
      return renderChildren(node.children, base);
  }
}

function renderList(node, base) {
  const ordered = node.tag === "ol";
  const items = [];

  for (const child of node.children) {
    const isItem = typeof child !== "string" && child.tag === "li";
    const text = renderChildren(isItem ? child.children : [child], base, true);
    if (text) items.push(text);
  }

  return items
    .map((text, index) => {
      const marker = ordered ? `${index + 1}.` : "-";
      const padding = " ".repeat(marker.length + 1);
      const lines = text.split("\n").map((line, row) => (row === 0 || !line ? line : padding + line));
      return `${marker} ${lines.join("\n")}`;
    })
    .join("\n");
}

function renderCodeBlock(node) {
  const code = node.children.find((child) => typeof child !== "string" && child.tag === "code");
  const language = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(attribute((code ?? node).attrs, "class") ?? "")?.[1] ?? "";
  const content = rawText(node).replace(/\r/g, "").replace(/^\n/, "").trimEnd();
  if (!content.trim()) return "";

  let longestRun = 0;
  for (const [run] of content.matchAll(/`+/g)) longestRun = Math.max(longestRun, run.length);
  const fence = "`".repeat(Math.max(3, longestRun + 1));

  return `${fence}${language}\n${content}\n${fence}`;
}

function quote(text) {
  return text
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

function renderTable(node, base) {
  const rows = [];
  collectRows(node, rows, base);

  let width = 0;
  for (const row of rows) width = Math.max(width, row.length);
  if (width === 0) return "";

  const line = (cells) => `| ${[...cells, ...Array(width - cells.length).fill("")].join(" | ")} |`;
  return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
}

function collectRows(node, rows, base) {
  for (const child of node.children) {
    if (typeof child === "string" || DROPPED.has(child.tag) || child.tag === "table") continue;

    if (child.tag === "tr") {
      const cells = child.children
        .filter((cell) => typeof cell !== "string" && (cell.tag === "td" || cell.tag === "th"))
        .map((cell) => cellText(cell, base));
      if (cells.length > 0) rows.push(cells);
    } else {
      collectRows(child, rows, base);
    }
  }
}

function cellText(cell, base) {
  return renderChildren(cell.children, base, true)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\|/g, "\\|");
}

// --- rendering: inline ---------------------------------------------------

function inlineChildren(node, base) {
  let output = "";
  for (const child of node.children) {
    if (typeof child === "string") output += plainText(child);
    else if (!DROPPED.has(child.tag)) output += renderInline(child, base);
  }
  return output;
}

function renderInline(node, base) {
  switch (node.tag) {
    case "br":
      return "\n";
    case "a":
      return renderLink(node, base);
    case "img":
      return renderImage(node, base);
    case "strong":
    case "b":
      return emphasize(inlineChildren(node, base), "**");
    case "em":
    case "i":
      return emphasize(inlineChildren(node, base), "_");
    case "code":
      return renderInlineCode(node);
    default: {
      // Unknown or block elements nested inside inline content (e.g. a card
      // wrapped in <a>) are flattened; blocks keep a space around them.
      const inner = inlineChildren(node, base);
      return BLOCKS.has(node.tag) ? ` ${inner} ` : inner;
    }
  }
}

function renderLink(node, base) {
  const inner = inlineChildren(node, base);
  const href = attribute(node.attrs, "href");
  const target = href ? safeUrl(href, base) : null;
  if (!target) return inner;
  return surround(inner, (label) => `[${oneLine(label)}](${target})`);
}

function renderImage(node, base) {
  const alt = oneLine(attribute(node.attrs, "alt") ?? "").replace(/[[\]]/g, "");
  if (!alt) return "";
  const src = attribute(node.attrs, "src");
  const target = src ? safeUrl(src, base) : null;
  return target ? `![${alt}](${target})` : alt;
}

function renderInlineCode(node) {
  const content = oneLine(rawText(node));
  if (!content) return "";
  return content.includes("`") ? `\`\` ${content} \`\`` : `\`${content}\``;
}

function emphasize(inner, mark) {
  return surround(inner, (core) => `${mark}${core}${mark}`);
}

// Applies `wrap` to the trimmed text, keeping the edge whitespace outside the markers.
function surround(inner, wrap) {
  const core = inner.trim();
  if (!core) return inner.includes("\n") ? "\n" : inner ? " " : "";
  const leading = inner.slice(0, inner.length - inner.trimStart().length);
  const trailing = inner.slice(inner.trimEnd().length);
  return leading + wrap(core) + trailing;
}

// Absolute http(s)/mailto URL, or null (javascript:, data:, empty, "#fragment", unparsable).
function safeUrl(value, base) {
  const href = value.trim();
  if (!href || href.startsWith("#")) return null;
  const url = resolveUrl(href, base);
  if (!url || !SAFE_PROTOCOLS.has(url.protocol)) return null;
  return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

// --- text helpers --------------------------------------------------------

function plainText(raw) {
  return decodeHtmlEntities(raw).replace(/\s+/g, " ");
}

function oneLine(text) {
  return text.replace(/\s+/g, " ").trim();
}

// Cleans the inline run collected between two blocks.
function tidyInline(text) {
  return text
    .replace(/ {2,}/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Text content with whitespace preserved (code), <br> as newline.
function rawText(node) {
  let output = "";
  for (const child of node.children) {
    if (typeof child === "string") output += decodeHtmlEntities(child);
    else if (child.tag === "br") output += "\n";
    else if (!DROPPED.has(child.tag)) output += rawText(child);
  }
  return output;
}
