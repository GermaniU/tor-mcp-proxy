// Minimal client for Tor's control protocol (control-spec): just enough to run
// PROTOCOLINFO -> AUTHENTICATE -> SIGNAL NEWNYM -> QUIT over node:net.
//
// Credentials (password, auth cookie) and the cookie path never appear in
// error messages: every failure is mapped to a fixed, readable message.
import { readFile as fsReadFile } from "node:fs/promises";
import { connect as netConnect } from "node:net";

export const MAX_CONTROL_TIMEOUT_MS = 5_000;
const COOKIE_BYTES = 32;

export class ControlPortError extends Error {
  constructor(message) {
    super(message);
    this.name = "ControlPortError";
  }
}

const REPLY_HINTS = {
  PROTOCOLINFO: "Tor did not accept PROTOCOLINFO",
  AUTHENTICATE: "Tor rejected the ControlPort credentials. Check TOR_CONTROL_PASSWORD (HashedControlPassword) or the cookie file permissions",
  "SIGNAL NEWNYM": "Tor refused SIGNAL NEWNYM"
};

const replyFailure = (command, code) => new ControlPortError(`${REPLY_HINTS[command]} (Tor replied ${code}).`);

// Sends SIGNAL NEWNYM and resolves once Tor answers `250 OK`; rejects with a
// ControlPortError otherwise.
export async function signalNewnym({
  host,
  port,
  password = "",
  cookiePath = "",
  timeoutMs = MAX_CONTROL_TIMEOUT_MS,
  connect = netConnect,
  readFile = fsReadFile
}) {
  if (/[\r\n\0]/.test(password)) {
    throw new ControlPortError("TOR_CONTROL_PASSWORD must not contain line breaks.");
  }

  const socket = connect({ host, port });
  const channel = openChannel(socket, Math.min(timeoutMs, MAX_CONTROL_TIMEOUT_MS));

  try {
    await channel.next(); // "connected"

    const info = await channel.send("PROTOCOLINFO 1", "PROTOCOLINFO");
    const authentication = await authenticationCommand(parseProtocolInfo(info.lines), { password, cookiePath, readFile });
    await channel.send(authentication, "AUTHENTICATE");
    await channel.send("SIGNAL NEWNYM", "SIGNAL NEWNYM");
    await channel.send("QUIT", "QUIT").catch(() => {}); // the signal is already delivered
  } finally {
    channel.close();
  }
}

// Wraps the socket as a strict request/response channel with one overall
// deadline. `next()` yields the next complete reply (or the failure).
function openChannel(socket, timeoutMs) {
  const replies = [];
  let waiter = null;
  let failure = null;
  let buffer = "";
  let inData = false;
  let current = { lines: [] };

  const abort = (error) => {
    failure ??= error;
    waiter?.reject(failure);
    waiter = null;
    socket.destroy();
  };
  const deliver = (reply) => {
    if (waiter) {
      waiter.resolve(reply);
      waiter = null;
    } else {
      replies.push(reply);
    }
  };

  const timer = setTimeout(
    () => abort(new ControlPortError(`The Tor ControlPort did not answer within ${timeoutMs / 1000} s.`)),
    timeoutMs
  );

  socket.on("connect", () => deliver({ lines: [] }));
  socket.on("error", (error) =>
    abort(
      new ControlPortError(
        error?.code === "ECONNREFUSED"
          ? "Could not connect to the Tor ControlPort (connection refused). Enable `ControlPort 9051` in torrc and make TOR_CONTROL_PORT match."
          : `Could not talk to the Tor ControlPort (${error?.code ?? "socket error"}).`
      )
    )
  );
  socket.on("close", () => abort(new ControlPortError("The Tor ControlPort closed the connection unexpectedly.")));
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    if (buffer.length > 65_536) {
      abort(new ControlPortError("The Tor ControlPort sent an oversized reply."));
      return;
    }

    let end;
    while ((end = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, end).replace(/\r$/, "");
      buffer = buffer.slice(end + 1);

      if (inData) {
        inData = line !== ".";
        continue;
      }

      const match = /^(\d{3})([- +])(.*)$/.exec(line);
      if (!match) {
        abort(new ControlPortError("The Tor ControlPort sent a malformed reply."));
        return;
      }

      current.code = Number(match[1]);
      current.lines.push(match[3]);
      inData = match[2] === "+";
      if (match[2] === " ") {
        deliver(current);
        current = { lines: [] };
      }
    }
  });

  const next = () => {
    if (replies.length > 0) return Promise.resolve(replies.shift());
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      waiter = { resolve, reject };
    });
  };

  return {
    next,
    // `command` is the full line to send; `label` names it for errors and is
    // never the line itself, which may carry credentials.
    async send(command, label) {
      socket.write(`${command}\r\n`);
      const reply = await next();
      if (reply.code !== 250) throw replyFailure(label, reply.code);
      return reply;
    },
    close() {
      clearTimeout(timer);
      socket.destroy();
    }
  };
}

function parseProtocolInfo(lines) {
  const auth = lines.map((line) => /^AUTH METHODS=([A-Z0-9,]+)(?: COOKIEFILE="((?:[^"\\]|\\.)*)")?/.exec(line)).find(Boolean);
  return {
    methods: new Set(auth?.[1].split(",") ?? []),
    cookieFile: auth?.[2]?.replace(/\\(.)/g, "$1") ?? ""
  };
}

async function authenticationCommand({ methods, cookieFile }, { password, cookiePath, readFile }) {
  if (password && methods.has("HASHEDPASSWORD")) {
    return `AUTHENTICATE "${password.replace(/[\\"]/g, "\\$&")}"`;
  }

  if (methods.has("COOKIE")) {
    return `AUTHENTICATE ${(await readCookie(cookiePath || cookieFile, readFile)).toString("hex")}`;
  }

  if (methods.has("NULL")) {
    return "AUTHENTICATE";
  }

  if (methods.has("HASHEDPASSWORD")) {
    throw new ControlPortError("Tor requires a password for its ControlPort: set TOR_CONTROL_PASSWORD.");
  }

  throw new ControlPortError(
    "Tor offers no supported ControlPort authentication method (supported: cookie, password, none; SAFECOOKIE is not implemented). " +
      "Enable `CookieAuthentication 1` or `HashedControlPassword` in torrc."
  );
}

async function readCookie(path, readFile) {
  let cookie = null;
  try {
    cookie = path ? await readFile(path) : null;
  } catch {
    // fall through to the same readable error; the path is deliberately not echoed
  }

  if (cookie?.length !== COOKIE_BYTES) {
    throw new ControlPortError(
      "Could not read a valid Tor auth cookie. Set TOR_CONTROL_COOKIE_PATH to Tor's control.authcookie and make sure this user can read it."
    );
  }

  return cookie;
}
