import { AppShell } from "@/components/layout/app-shell";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import {
  InactiveAccountError,
  MissingProfileError,
  requireAuthContext,
  UnauthenticatedError,
} from "@/lib/auth/context";

export default async function DashboardPage() {
  let context;
  try {
    context = await requireAuthContext();
  } catch (error) {
    if (error instanceof MissingProfileError) redirect("/login?error=account");
    if (error instanceof InactiveAccountError) redirect("/login?error=inactive");
    if (error instanceof UnauthenticatedError) redirect("/login");
    redirect("/login?error=config");
  }

  const assignedBranches = await prisma.branch.findMany({
    where: {
      businessId: context.businessId,
      id: { in: [...context.branchIds] },
      isActive: true,
    },
  });

  return (
    <AppShell email={context.email}>
      <div className="mx-auto max-w-5xl">
        <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
        <h1 className="mt-1 text-2xl font-semibold text-stone-950">Dashboard</h1>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <p className="text-sm text-stone-600">Branches configured</p>
            <p className="mt-2 text-3xl font-semibold text-stone-950">{assignedBranches.length}</p>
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
