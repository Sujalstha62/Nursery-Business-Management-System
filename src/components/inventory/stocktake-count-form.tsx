"use client";

import { useState } from "react";
import { submitStocktake } from "@/app/inventory/inventory-actions";

export type StocktakeCountRow = {
  id: string;
  label: string;
  unit: string;
  systemQuantity: string;
};

export function StocktakeCountForm({
  sessionId,
  lines,
}: {
  sessionId: string;
  lines: StocktakeCountRow[];
}) {
  const [counts, setCounts] = useState<Record<string, string>>({});

  return (
    <form action={submitStocktake} className="mt-4">
      <input type="hidden" name="sessionId" value={sessionId} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="px-3 py-2">Product / variant</th>
              <th className="px-3 py-2">System stock</th>
              <th className="px-3 py-2">Physical count</th>
              <th className="px-3 py-2">Difference</th>
              <th className="px-3 py-2">Reason if different</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {lines.map((line) => {
              const count = counts[line.id];
              const difference = count !== undefined && count !== ""
                ? Number(count) - Number(line.systemQuantity)
                : null;
              return (
                <tr key={line.id}>
                  <td className="px-3 py-3">{line.label}</td>
                  <td className="px-3 py-3">{line.systemQuantity} {line.unit}</td>
                  <td className="px-3 py-3">
                    <label className="sr-only" htmlFor={`count-${line.id}`}>Physical count for {line.label}</label>
                    <input
                      id={`count-${line.id}`}
                      name={`counted:${line.id}`}
                      type="number"
                      min="0"
                      step="0.001"
                      required
                      value={count ?? ""}
                      onChange={(event) => setCounts((previous) => ({ ...previous, [line.id]: event.target.value }))}
                      className="w-32 rounded border border-stone-300 px-2 py-1"
                    />
                  </td>
                  <td className="px-3 py-3">
                    <output aria-live="polite">
                      {difference === null ? "—" : `${difference > 0 ? "+" : ""}${difference.toFixed(3)} ${line.unit}`}
                    </output>
                  </td>
                  <td className="px-3 py-3">
                    <label className="sr-only" htmlFor={`reason-${line.id}`}>Reason if different for {line.label}</label>
                    <input id={`reason-${line.id}`} name={`reason:${line.id}`} maxLength={500} className="w-full min-w-40 rounded border border-stone-300 px-2 py-1" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-amber-900">Submission is blocked if any stock movement has occurred since this count started.</p>
      <button className="mt-3 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Submit count for approval</button>
    </form>
  );
}
