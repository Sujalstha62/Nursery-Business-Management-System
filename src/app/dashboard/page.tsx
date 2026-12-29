import { AppShell } from "@/components/layout/app-shell";
import { redirect } from "next/navigation";
import {
  InactiveAccountError,
  MissingProfileError,
  requireAuthContext,
  UnauthenticatedError,
} from "@/lib/auth/context";
import { findAccessibleBranches } from "@/lib/tenant-db";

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

  const assignedBranches = await findAccessibleBranches(context);

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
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
            Your catalogue and branch inventory are ready to manage. Use the navigation to review products, stock movements, adjustments, stocktaking, production entries, and low-stock items.
          </p>
        </section>
      </div>
    </AppShell>
  );
}
