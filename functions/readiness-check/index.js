import { BANK_CLAIM_PATH, BANK_REVIEWER_CAMPAIGN } from "../../assets/measurement-schema.js";

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const campaign = url.searchParams.get("utm_campaign")?.trim().toLowerCase();
  if (!["GET", "HEAD"].includes(request.method) || campaign !== BANK_REVIEWER_CAMPAIGN) return next();

  // Serve the pilot form at the approved ad URL so the browser retains its click attribution.
  const assetUrl = new URL(BANK_CLAIM_PATH, url.origin);
  const asset = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method, headers: request.headers }));
  const response = new Response(asset.body, asset);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
