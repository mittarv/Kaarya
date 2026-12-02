import { lookup } from "node:dns";
import { isIP } from "node:net";
import type { ConnectionOptions } from "node:tls";
import { ImapFlow } from "imapflow";

export type LeaveMailboxConfig = {
  host: string;
  port: number;
  username: string;
  password: string;
  folder?: string;
};

const lookupAll = (host: string) =>
  new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    lookup(host, { all: true, verbatim: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });

const ipv4IsPublic = (address: string) => {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => part < 0 || part > 255)) return false;
  const [a, b] = octets;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) ||
    a >= 224
  );
};

const ipv6IsPublic = (address: string) => {
  const normalized = address.toLowerCase().split("%")[0];
  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff")
  ) {
    return false;
  }
  if (normalized.startsWith("::ffff:")) {
    return ipv4IsPublic(normalized.slice("::ffff:".length));
  }
  return true;
};

const resolvePublicHost = async (input: string) => {
  const host = input.trim().replace(/\.$/, "").toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isIP(host)
  ) {
    throw new Error("Use a public IMAP server hostname.");
  }

  const addresses = await lookupAll(host);
  if (
    !addresses.length ||
    addresses.some(({ address, family }) =>
      family === 4 ? !ipv4IsPublic(address) : !ipv6IsPublic(address),
    )
  ) {
    throw new Error("The IMAP server must resolve to a public internet address.");
  }
  return { host, address: addresses[0] };
};

export const createLeaveImapClient = async (config: LeaveMailboxConfig) => {
  if (config.port !== 993) {
    throw new Error("Use IMAP over TLS on port 993 to protect mailbox credentials.");
  }
  const { host, address } = await resolvePublicHost(config.host);
  const pinnedLookup: NonNullable<ConnectionOptions["lookup"]> = (_hostname, options, callback) => {
    if (typeof options === "object" && options.all) {
      callback(null, [address]);
      return;
    }
    callback(null, address.address, address.family);
  };
  const tls: ConnectionOptions = { rejectUnauthorized: true, lookup: pinnedLookup };

  return new ImapFlow({
    host,
    port: 993,
    secure: true,
    servername: host,
    tls,
    auth: { user: config.username, pass: config.password },
    disableAutoIdle: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    logger: false,
  });
};

export const testLeaveMailboxConnection = async (config: LeaveMailboxConfig) => {
  const client = await createLeaveImapClient(config);
  try {
    await client.connect();
    const info = await client.mailboxOpen(config.folder?.trim() || "INBOX");
    return {
      mailboxName: info.path,
      uidValidity: Number(info.uidValidity),
      lastUid: Math.max(0, info.uidNext - 1),
    };
  } finally {
    if (client.usable) await client.logout().catch(() => undefined);
  }
};
