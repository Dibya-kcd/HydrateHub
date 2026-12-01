const STATIC_ASSET_PREFIXES = [
  "/assets/",
  "/src/",
  "/@vite/",
  "/@react-refresh",
  "/@fs/",
  "/@id/",
  "/node_modules/",
];

const STATIC_ASSET_EXT_RE =
  /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|json|webmanifest|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|wasm)$/i;

/**
 * Returns true when an incoming URL targets a static asset, JS/CSS chunk, or Vite module
 * rather than an HTML SPA navigation route. Used to prevent SPA fallback from serving
 * HTTP 200 text/html for missing/stale chunks.
 */
export function isStaticAssetOrModuleRequest(urlPath: string): boolean {
  const clean = String(urlPath || "").split(/[?#]/)[0].trim().toLowerCase();
  if (!clean || clean === "/") return false;
  if (STATIC_ASSET_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return true;
  }
  return STATIC_ASSET_EXT_RE.test(clean);
}
