// Cloudflare Worker: relays OTP SMS requests to SMSIndiaHub for servers that can't reach it directly.
// Setup: deploy/README.md, section 6. Turn off the Worker's logs and traces: URLs carry the API key and OTP.
// Replace both placeholders with the server's real addresses (servers often use IPv6 first).
const ALLOWED = new Set(["SERVER_IPV4", "SERVER_IPV6"]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (
      request.method !== "GET" ||
      url.pathname !== "/vendorsms/pushsms.aspx"
    ) {
      return new Response("Not found", { status: 404 });
    }
    const ip = request.headers.get("CF-Connecting-IP");
    if (!ALLOWED.has(ip)) {
      return new Response(`Forbidden: ${ip}`, { status: 403 });
    }
    try {
      const target =
        "https://cloud.smsindiahub.in/vendorsms/pushsms.aspx" + url.search;
      const answer = await fetch(target, {
        signal: AbortSignal.timeout(12000),
      });
      return new Response(await answer.text(), {
        status: answer.status,
        headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
      });
    } catch {
      return new Response("Relay could not reach SMS India Hub", {
        status: 502,
      });
    }
  },
};
