import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    console.error("supabase_logout_failed");
  }
  const response = NextResponse.redirect(new URL("/login", request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  for (const { name } of request.cookies.getAll()) {
    if (/^sb-.+-auth-token(?:\.\d+)?$/.test(name) || /^sb-.+-auth-token-code-verifier$/.test(name)) {
      response.cookies.set(name, "", {
        httpOnly: false,
        maxAge: 0,
        path: "/",
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
      });
    }
  }
  return response;
}
