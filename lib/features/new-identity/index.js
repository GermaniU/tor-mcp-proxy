// new_identity — ask Tor for fresh circuits (SIGNAL NEWNYM) through its
// ControlPort. Opt-in: without TOR_CONTROL_PORT the tool only explains how to
// enable it. Tor ignores NEWNYM signals sent less than 10 s apart, so those are
// answered locally with the remaining wait instead of pretending to succeed.
import { z } from "zod";
import { ControlPortError } from "../../shared/net/control.js";
import { failure, success } from "../../shared/mcp/results.js";

export const NEWNYM_COOLDOWN_MS = 10_000;

const inputShape = {};

export const newIdentityTool = {
  name: "new_identity",
  definition: {
    title: "New Identity",
    description:
      "Ask Tor for fresh circuits (SIGNAL NEWNYM) so new connections use new exit nodes, including those of existing " +
      "session_id sessions. Disabled unless TOR_CONTROL_PORT is configured. Tor ignores signals sent less than 10 seconds apart.",
    inputSchema: inputShape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  schema: z.object(inputShape).strict(),
  logFields: () => ({}),
  handler: newIdentity
};

// Rate-limit state per control client, so separate servers (and tests) never share it.
const states = new WeakMap();

export async function newIdentity(_input, { control }, { now = Date.now } = {}) {
  if (!control.enabled) {
    return failure(
      "new_identity is disabled. To enable it, add `ControlPort 9051` and `CookieAuthentication 1` to Tor's torrc, " +
        "restart Tor, and set TOR_CONTROL_PORT=9051 for this server (see docs/INSTALL.md)."
    );
  }

  const state = states.get(control) ?? { lastSuccessAt: -Infinity, inFlight: false };
  states.set(control, state);

  if (state.inFlight) {
    return failure("A new_identity request is already in progress. Wait for it to finish.");
  }

  const waitMs = state.lastSuccessAt + NEWNYM_COOLDOWN_MS - now();
  if (waitMs > 0) {
    return failure(
      `Rate limited: Tor ignores NEWNYM signals sent less than 10 seconds apart. Retry in ${Math.ceil(waitMs / 1000)} s.`
    );
  }

  state.inFlight = true;
  try {
    await control.signalNewnym();
    state.lastSuccessAt = now();
  } catch (error) {
    if (error instanceof ControlPortError) {
      return failure(error.message);
    }
    throw error;
  } finally {
    state.inFlight = false;
  }

  return success(
    "New identity requested (SIGNAL NEWNYM accepted). New connections — including those of existing session_id " +
      "sessions — will use fresh circuits. Tor may take a few seconds to apply it; verify with check_exit_ip."
  );
}
