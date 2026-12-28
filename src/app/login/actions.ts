"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loginSchema } from "@/lib/validation/auth";

export async function login(formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) redirect("/login?error=invalid");

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword(parsed.data);
    if (error) redirect("/login?error=credentials");
  } catch (error) {
    if (error instanceof Error && error.message === "MISSING_SUPABASE_CONFIGURATION") {
      redirect("/login?error=config");
    }
    redirect("/login?error=credentials");
  }

  redirect("/dashboard");
}
