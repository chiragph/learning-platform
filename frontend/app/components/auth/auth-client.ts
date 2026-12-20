export type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: "STUDENT" | "INSTRUCTOR" | "ADMIN";
};

export async function authRequest<T>(path: string, body?: Record<string, unknown>, scope?: "student" | "instructor" | "admin"): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(`/api/auth/${path}${scope ? `?scope=${scope}` : ""}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted) throw new Error("The server took too long to respond. Please try again.");
    throw new Error("Unable to reach the server. Please try again.");
  } finally {
    window.clearTimeout(timer);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = response.status < 500 && typeof result?.message === "string"
      ? result.message
      : "Authentication is temporarily unavailable. Please try again.";
    throw new Error(message);
  }
  return result as T;
}
