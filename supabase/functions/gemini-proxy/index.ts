// Forwards Gemini API calls from the Render server. Deploy with JWT verification OFF;
// access is protected by the x-proxy-secret header instead.
// Call it with header "x-region: us-east-1" so it runs in a Gemini-supported region.
Deno.serve(async (req) => {
  if (req.headers.get("x-proxy-secret") !== Deno.env.get("PROXY_SECRET")) {
    return new Response("forbidden", { status: 403 });
  }
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/(functions\/v1\/)?gemini-proxy/, "");
  const target = "https://generativelanguage.googleapis.com" + path + url.search;

  const headers = new Headers(req.headers);
  ["host", "authorization", "x-proxy-secret", "x-region"].forEach((h) => headers.delete(h));

  return fetch(target, {
    method: req.method,
    headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : req.body,
  });
});
