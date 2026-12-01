// Deploy as a Cloudflare Email Worker. Set KAARYA_INBOUND_URL and
// KAARYA_INBOUND_TOKEN as Worker secrets; never commit their values.
export default {
  async email(message, env) {
    if (message.rawSize > 1_000_000) {
      message.setReject("Email is too large for leave processing.");
      return;
    }
    const response = await fetch(env.KAARYA_INBOUND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.KAARYA_INBOUND_TOKEN}`,
        "Content-Type": "message/rfc822",
      },
      body: message.raw,
    });
    if (!response.ok) throw new Error(`Kaarya rejected the email (${response.status}).`);
  },
};
