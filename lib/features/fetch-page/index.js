// fetch_page — fetch a page through Tor and return text, Markdown or raw HTML.
import { htmlToMarkdown } from "../../shared/html/markdown.js";
import { htmlToText } from "../../shared/html/text.js";
import { cancelBody, isTextualContentType, mediaTypeOf } from "../../shared/net/http.js";
import { isBlockedStatus } from "../../shared/net/tor.js";
import { errorFailure, failure, statusFailure, success } from "../../shared/mcp/results.js";
import { inputSchema, inputShape } from "./schema.js";

export const fetchPageTool = {
  name: "fetch_page",
  definition: {
    title: "Fetch Page",
    description:
      "Fetch an HTTP(S) or .onion page through Tor and return its text, readable Markdown of the main content (format: markdown) or raw HTML. " +
      "Supports GET/POST/PUT/PATCH and sticky sessions (same circuit + cookies) via session_id.",
    inputSchema: inputShape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
  },
  schema: inputSchema,
  logFields: (input) => ({ url: input.url, method: input.method ?? "GET", session: Boolean(input.session_id) }),
  handler: fetchPage
};

export async function fetchPage({ url, format, raw = false, method = "GET", body, content_type, session_id }, { web, sessions }) {
  let destination;
  try {
    destination = await web.assertAllowed(url);
  } catch (error) {
    return errorFailure(error);
  }

  const outputFormat = format ?? (raw ? "html" : "text");
  const session = session_id ? sessions.getOrCreate(session_id) : null;
  const headers = content_type ? { "content-type": content_type } : {};

  return web.run(
    async (circuit) => {
      // `finalUrl` is where the redirects ended; relative links resolve against it.
      const { response, url: finalUrl } = await web.fetch(circuit, destination, { method, headers, body, cookieJar: session?.cookies });

      const contentType = response.headers.get("content-type");
      if (!isTextualContentType(contentType)) {
        await cancelBody(response.body);
        return {
          done: true,
          result: failure(`The destination returned a non-text content type (${contentType}). Use download_file for binary files.`)
        };
      }

      const text = await web.readText(response);

      if (!response.ok) {
        return { done: !isBlockedStatus(response.status), result: statusFailure(response.status) };
      }

      return { done: true, result: success(render(text, outputFormat, contentType, finalUrl)) };
    },
    { session }
  );
}

function render(text, format, contentType, finalUrl) {
  if (format === "html") return text;
  if (format === "text") return htmlToText(text);
  // Markdown only makes sense for HTML; JSON, plain text, XML... pass through untouched.
  return isHtmlContentType(contentType) ? htmlToMarkdown(text, finalUrl) : text;
}

function isHtmlContentType(contentType) {
  const mediaType = mediaTypeOf(contentType);
  return !mediaType || mediaType === "text/html" || mediaType === "application/xhtml+xml";
}
