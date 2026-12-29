import { AppShell } from "@/components/layout/app-shell";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";
import { StocktakeCountForm } from "@/components/inventory/stocktake-count-form";
import { decideStocktake, startStocktake } from "@/app/inventory/inventory-actions";
import { requireInventoryPageContext } from "@/lib/inventory/page-access";
import { findAccessibleBranches } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/regional";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function StocktakingPage({ searchParams }: { searchParams: SearchParams }) {
  const context = await requireInventoryPageContext(["inventory.stocktake", "inventory.stocktake.approve"]);
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : "";
  const canStart = context.permissions.has("inventory.stocktake");
  const canApprove = context.permissions.has("inventory.stocktake.approve");
  const [branches, sessions] = await Promise.all([
    findAccessibleBranches(context),
    prisma.stocktakeSession.findMany({
      where: {
        businessId: context.businessId,
        branchId: { in: [...context.branchIds] },
      },
      include: {
        branch: { select: { name: true } },
        starter: { select: { firstName: true, lastName: true } },
        approver: { select: { firstName: true, lastName: true } },
        lines: {
          include: {
            variant: {
              include: { product: { select: { name: true } } },
            },
            counter: { select: { firstName: true, lastName: true } },
          },
          orderBy: { variant: { name: "asc" } },
        },
      },
      orderBy: { startedAt: "desc" },
      take: 20,
    }),
  ]);

  return (
    <AppShell email={context.email} permissions={[...context.permissions]}>
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-sm font-medium text-emerald-700">{context.businessName}</p>
          <h1 className="mt-1 text-2xl font-semibold text-stone-950">Stocktaking</h1>
          <p className="mt-1 text-sm text-stone-600">Count physical stock, submit discrepancies, and apply approved changes through the stock ledger.</p>
        </header>
        {error === "stale" ? (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            Stock changed during the count. This session was closed without applying its counts; start a new stocktake.
          </p>
        ) : error ? (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            The stocktake could not be submitted. Check the session and count values.
          </p>
        ) : null}

        {canStart ? (
          <section className="rounded-xl border border-emerald-100 bg-white p-5">
            <h2 className="font-semibold text-stone-900">Start a branch count</h2>
            <form action={startStocktake} className="mt-3 flex flex-wrap items-end gap-3">
              <label className="block min-w-60 text-sm font-medium text-stone-700">
                Branch
                <select name="branchId" required className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
                  {branches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Start stocktake</button>
            </form>
          </section>
        ) : null}

        <section className="space-y-4">
          <h2 className="font-semibold text-stone-900">Recent stocktake sessions</h2>
          {sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">No stocktaking sessions yet.</div>
          ) : sessions.map((session) => {
            const isOpen = session.status === "PENDING" && !session.submittedAt;
            const awaitingApproval = session.status === "PENDING" && Boolean(session.submittedAt);
            const discrepancies = session.lines.filter((line) => line.difference !== null && line.difference !== 0);
            return (
              <article key={session.id} className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-stone-900">{session.branch.name} · {session.status.toLowerCase()}</h3>
                    <p className="text-xs text-stone-500">Started by {session.starter.firstName} {session.starter.lastName} · {formatDateTime(session.startedAt)} · {session.lines.length} items</p>
                    {session.submittedAt ? <p className="text-xs text-stone-500">Submitted {formatDateTime(session.submittedAt)}</p> : null}
                  </div>
                  {session.approver ? <p className="text-xs text-stone-500">Decided by {session.approver.firstName} {session.approver.lastName}</p> : null}
                </div>

                {isOpen && canStart ? (
                  <StocktakeCountForm
                    sessionId={session.id}
                    lines={session.lines.map((line) => ({
                      id: line.id,
                      label: `${line.variant.product.name} · ${line.variant.name} (${line.variant.sku})`,
                      unit: line.variant.unit,
                      systemQuantity: line.systemQuantity.toString(),
                    }))}
                  />
                ) : null}

                {awaitingApproval ? (
                  <>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[560px] text-left text-sm">
                        <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                          <tr><th className="px-3 py-2">Product / variant</th><th className="px-3 py-2">System</th><th className="px-3 py-2">Counted</th><th className="px-3 py-2">Difference / reason</th><th className="px-3 py-2">Counted by</th></tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {session.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="px-3 py-2">{line.variant.product.name} · {line.variant.name}</td>
                              <td className="px-3 py-2">{line.systemQuantity.toString()} {line.variant.unit}</td>
                              <td className="px-3 py-2">{line.countedQuantity?.toString() ?? "—"} {line.variant.unit}</td>
                              <td className="px-3 py-2">{line.difference?.toString() ?? "—"} {line.variant.unit}{line.reason ? ` · ${line.reason}` : ""}</td>
                              <td className="px-3 py-2">{line.counter ? `${line.counter.firstName} ${line.counter.lastName}` : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-xs text-amber-900">{discrepancies.length} discrepancy{discrepancies.length === 1 ? "" : "ies"} · Approval is blocked if any stock movement has occurred since the count began.</p>
                    {canApprove ? (
                      <form action={decideStocktake} className="mt-3 flex flex-wrap items-end gap-3 border-t border-stone-100 pt-3">
                        <input type="hidden" name="sessionId" value={session.id} />
                        <label className="min-w-60 flex-1 text-sm font-medium text-stone-700">
                          Approval remarks
                          <input name="remarks" maxLength={1000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
                        </label>
                        <ConfirmSubmitButton
                          name="decision"
                          value="approve"
                          className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white"
                          confirmMessage="Approve this stocktake and apply its discrepancies to inventory?"
                        >
                          Approve and apply differences
                        </ConfirmSubmitButton>
                        <ConfirmSubmitButton
                          name="decision"
                          value="reject"
                          className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-800"
                          confirmMessage="Reject this stocktake?"
                        >
                          Reject count
                        </ConfirmSubmitButton>
                      </form>
                    ) : null}
                  </>
                ) : null}
              </article>
            );
          })}
        </section>
      </div>
    </AppShell>
  );
}
