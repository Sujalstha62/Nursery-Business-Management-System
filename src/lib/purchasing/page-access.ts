import { redirect } from "next/navigation";
import {
  type AuthContext,
  ForbiddenError,
  InactiveAccountError,
  MissingProfileError,
  requireAuthContext,
  UnauthenticatedError,
} from "@/lib/auth/context";

export async function requirePurchasingPageContext(permission: string | string[]) {
  let context: AuthContext;
  try {
    context = await requireAuthContext();
  } catch (error) {
    if (error instanceof MissingProfileError) redirect("/login?error=account");
    if (error instanceof InactiveAccountError) redirect("/login?error=inactive");
    if (error instanceof UnauthenticatedError) redirect("/login");
    if (error instanceof ForbiddenError) redirect("/dashboard?error=forbidden");
    throw error;
  }
  const required = Array.isArray(permission) ? permission : [permission];
  if (!required.some((key) => context.permissions.has(key))) {
    redirect("/dashboard?error=forbidden");
  }
  return context;
}
