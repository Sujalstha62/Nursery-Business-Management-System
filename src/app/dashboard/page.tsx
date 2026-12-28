import { AppShell } from "@/components/layout/app-shell";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";

export default async function DashboardPage() {
  let email: string | null = null;
  let businessName = "The Evergreen Nursery";
  let branchCount = 2;

  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    email = data.user?.email ?? null;
    if (data.user) {
      const profile = await prisma.userProfile.findUnique({
        where: { id: data.user.id },
        include: { business: { include: { branches: true } } },
      });
      if (profile) {
        businessName = profile.business.name;
        branchCount = profile.business.branches.length;
      }
    }
  } catch {
    email = null;
  }

  return (
    <AppShell email={email}>
      <div className="mx-auto max-w-5xl">
        <p className="text-sm font-medium text-emerald-700">{businessName}</p>
        <h1 className="mt-1 text-2xl font-semibold text-stone-950">Dashboard</h1>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <p className="text-sm text-stone-600">Branches configured</p>
            <p className="mt-2 text-3xl font-semibold text-stone-950">{branchCount}</p>
          </section>
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <p className="text-sm text-stone-600">Regional setup</p>
            <p className="mt-2 text-base font-semibold text-stone-950">NPR · en-NP · Asia/Kathmandu</p>
          </section>
        </div>
        <section className="mt-4 rounded-xl border border-dashed border-stone-300 bg-white p-6">
          <h2 className="font-semibold text-stone-900">Foundation ready</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-600">
            Authentication, tenant isolation, branch assignments, configurable permissions, audit logging, and the application shell are configured. Operational modules are intentionally not included in this phase.
          </p>
        </section>
      </div>
    </AppShell>
  );
}
