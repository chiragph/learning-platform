export type Notice = {
  id: string;
  revision: number;
  title: string;
  body: string;
  alt: string;
  startsAt: string;
  endsAt: string | null;
  maxViews: number | null;
  archived: boolean;
  acknowledged?: boolean;
};
export async function request<T>(
  path: string,
  body?: unknown,
  method = "POST",
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : method,
    credentials: "same-origin",
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(
      response.status === 409
        ? "This changed elsewhere. Reload to see the latest version."
        : response.status === 400 && typeof error?.message === "string"
          ? error.message
          : response.status === 401
            ? "Sign in again to continue."
            : "Couldn’t complete your request. Try again.",
    );
  }
  return response.json();
}
export function picture(item: Notice, admin = false) {
  return item.alt
    ? `/api/${admin ? "admin" : "community"}/announcements/${item.id}/image?v=${item.revision}`
    : null;
}
export function problem(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}
