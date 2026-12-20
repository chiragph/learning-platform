
import type { AuthUser } from "../../components/auth/auth-client";

// The authenticated database role determines the destination.
export function instructorAccessAllowed(
  user: Pick<AuthUser, "email" | "role"> | null | undefined
) {
  return user?.role === "INSTRUCTOR";
}

export function accountHome(user: Pick<AuthUser, "email" | "role">) {
  return user.role === "ADMIN" ? "/admin" : instructorAccessAllowed(user) ? "/instructor" : "/dashboard";
}
