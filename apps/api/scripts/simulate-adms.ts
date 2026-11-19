/**
 * ADMS / eSSL Biometric Machine Simulator
 *
 * Simulates an eSSL / ZKTeco biometric device sending:
 * 1. Handshake: GET /iclock/cdata?SN=<sn>&options=all
 * 2. Heartbeat: GET /iclock/getrequest?SN=<sn>
 * 3. Punch:     POST /iclock/cdata?SN=<sn>&table=ATTLOG
 *
 * Usage:
 *   pnpm exec tsx scripts/simulate-adms.ts --sn CQZ7232860416 --user 183TBP --mode in
 *   pnpm exec tsx scripts/simulate-adms.ts --sn CQZ7232860416 --heartbeat
 */

const args = process.argv.slice(2);
const getArg = (flag: string, fallback = "") => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const baseUrl = getArg("--url", process.env.API_URL || "http://localhost:4000");
const sn = getArg("--sn", "CQZ7232860416");
const userId = getArg("--user", "183TBP");
const mode = getArg("--mode", "in").toLowerCase(); // "in" | "out"
const isHeartbeatOnly = args.includes("--heartbeat");

const inOutCode = mode === "out" ? 1 : 0;

function formatLocalTime(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function run() {
  console.log(`\n[Simulator] Target Server: ${baseUrl}`);
  console.log(`[Simulator] Device Serial: ${sn}`);

  // 1. Handshake
  console.log(`\n1. Sending Handshake (GET /iclock/cdata?SN=${sn}&options=all)...`);
  try {
    const handshakeRes = await fetch(
      `${baseUrl}/iclock/cdata?SN=${encodeURIComponent(sn)}&options=all`,
    );
    const handshakeText = await handshakeRes.text();
    console.log(`   Response (${handshakeRes.status}):`);
    console.log(
      handshakeText
        .trim()
        .split("\n")
        .map((l) => `     ${l}`)
        .join("\n"),
    );

    if (!handshakeRes.ok) {
      console.error(
        `\n[Error] Handshake failed. Make sure device '${sn}' is registered in Kaarya first!`,
      );
      return;
    }
  } catch (err) {
    console.error(`[Error] Could not connect to ${baseUrl}:`, (err as Error).message);
    return;
  }

  // 2. Heartbeat
  console.log(`\n2. Sending Heartbeat (GET /iclock/getrequest?SN=${sn})...`);
  const heartbeatRes = await fetch(`${baseUrl}/iclock/getrequest?SN=${encodeURIComponent(sn)}`);
  const heartbeatText = await heartbeatRes.text();
  console.log(`   Response (${heartbeatRes.status}): ${heartbeatText.trim()}`);

  if (isHeartbeatOnly) {
    console.log("\n[Simulator] Heartbeat test completed.");
    return;
  }

  // 3. Send Punch
  const nowStr = formatLocalTime();
  const attlogLine = `${userId}\t${nowStr}\t${inOutCode}\t1\t0\r\n`;
  console.log(`\n3. Sending Punch (POST /iclock/cdata?SN=${sn}&table=ATTLOG)...`);
  console.log(
    `   Punch Data: User=${userId}, Time=${nowStr}, Direction=${mode.toUpperCase()} (${inOutCode})`,
  );

  const punchRes = await fetch(
    `${baseUrl}/iclock/cdata?SN=${encodeURIComponent(sn)}&table=ATTLOG`,
    {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: attlogLine,
    },
  );
  const punchText = await punchRes.text();
  console.log(`   Response (${punchRes.status}): ${punchText.trim()}`);

  console.log("\n[Simulator] Punch simulation finished successfully!\n");
}

void run();
