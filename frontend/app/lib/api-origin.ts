// Shared by the build-time rewrite and server-side session checks.
export function apiOrigin(value = process.env.API_URL, hosted = process.env.VERCEL === "1") {
  const raw = value?.trim() || (hosted ? "" : "http://localhost:4000");
  const invalid = new Error("Set API_URL to the backend origin. Vercel requires a public HTTPS origin.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid;
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash ||
    !["/", "/api", "/api/"].includes(url.pathname) ||
    (hosted && (url.protocol !== "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) throw invalid;
  return url.origin;
}
