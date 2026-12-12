// check_exit_ip — show the IP address that destinations see and confirm it is
// a Tor exit. One call to the Tor Project's own check service gives both.
import { z } from "zod";
import { isBlockedStatus } from "../../shared/net/tor.js";
import { failure, statusFailure, structuredSuccess } from "../../shared/mcp/results.js";

export const EXIT_IP_ENDPOINT = "https://check.torproject.org/api/ip";

const inputShape = {};
const outputShape = { ip: z.string(), is_tor: z.boolean() };
const responseSchema = z.object({ IsTor: z.boolean(), IP: z.union([z.ipv4(), z.ipv6()]) });

export const checkExitIpTool = {
  name: "check_exit_ip",
  definition: {
    title: "Check Exit IP",
    description:
      "Return the public IP address that destinations see (the Tor exit node of a fresh circuit) and " +
      "confirm via check.torproject.org that it really is a Tor exit. Fails if traffic is not exiting through Tor.",
    inputSchema: inputShape,
    outputSchema: outputShape,
    annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: false }
  },
  schema: z.object(inputShape).strict(),
  logFields: () => ({}),
  handler: checkExitIp
};

export async function checkExitIp(_input, { web }, { endpoint = EXIT_IP_ENDPOINT } = {}) {
  return web.run(async (circuit) => {
    const { response } = await web.fetch(circuit, endpoint, { headers: { accept: "application/json" } });
    const body = await web.readText(response);

    if (!response.ok) {
      return { done: !isBlockedStatus(response.status), result: statusFailure(response.status) };
    }

    let payload;
    try {
      payload = responseSchema.safeParse(JSON.parse(body));
    } catch {
      return { done: true, result: failure("The exit-IP service returned invalid JSON.") };
    }

    if (!payload.success) {
      return { done: true, result: failure("The exit-IP service returned an invalid response.") };
    }

    const { IP: ip, IsTor: isTor } = payload.data;
    if (!isTor) {
      // Fail closed: never present a non-Tor exit as a success.
      return {
        done: true,
        result: failure(
          `Exit IP: ${ip} — WARNING: traffic is NOT exiting through Tor. Do not rely on anonymity; ` +
            "verify that the Tor daemon is running and that TOR_SOCKS5 points at a real Tor SOCKS5 port."
        )
      };
    }

    return { done: true, result: structuredSuccess(`Exit IP: ${ip} (Tor confirmed)`, { ip, is_tor: true }) };
  });
}
