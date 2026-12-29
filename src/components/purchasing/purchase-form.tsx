"use client";

import { useId, useRef, useState } from "react";
import { createPurchase } from "@/app/purchasing/actions";

type Option = { id: string; label: string };
type Branch = Option;
type Variant = Option & { productId: string };
type Line = { key: number; query: string; quantity: string; unitRate: string };

function decimalTicks(value: string) {
  if (!/^\d{1,10}(?:\.\d{0,4})?$/.test(value)) return BigInt(0);
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(10_000) + BigInt(fraction.padEnd(4, "0"));
}

function formatNpr(ticks: bigint) {
  const whole = (ticks / BigInt(10_000)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `NPR ${whole}.${(ticks % BigInt(10_000)).toString().padStart(4, "0")}`;
}

export function PurchaseForm({
  suppliers,
  branches,
  variants,
  today,
}: {
  suppliers: Option[];
  branches: Branch[];
  variants: Variant[];
  today: string;
}) {
  const listId = useId();
  const lineCounter = useRef(1);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [lines, setLines] = useState<Line[]>([
    { key: 0, query: "", quantity: "1", unitRate: "" },
  ]);
  const [discount, setDiscount] = useState("");
  const [charges, setCharges] = useState("");
  const selectedSupplier = suppliers.find(({ label }) => label === supplierQuery);
  const subtotalTicks = lines.reduce((total, line) => {
    const quantity = /^\d{1,10}$/.test(line.quantity) ? BigInt(line.quantity) : BigInt(0);
    return total + decimalTicks(line.unitRate) * quantity;
  }, BigInt(0));
  const discountTicks = decimalTicks(discount);
  const chargeTicks = decimalTicks(charges);
  const finalTotal = subtotalTicks >= discountTicks
    ? subtotalTicks - discountTicks + chargeTicks
    : BigInt(0);

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((current) => current.map((line) =>
      line.key === key ? { ...line, ...patch } : line,
    ));
  }

  return (
    <form action={createPurchase} className="space-y-5">
      <section className="grid gap-4 rounded-xl border border-emerald-100 bg-white p-5 sm:grid-cols-2">
        <label className="text-sm font-medium text-stone-700">
          Supplier
          <input
            list={`${listId}-suppliers`}
            value={supplierQuery}
            onChange={(event) => setSupplierQuery(event.target.value)}
            placeholder="Search supplier"
            required
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
          />
          <datalist id={`${listId}-suppliers`}>
            {suppliers.map(({ id, label }) => <option key={id} value={label} />)}
          </datalist>
          <input type="hidden" name="supplierId" value={selectedSupplier?.id ?? ""} />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Receiving branch
          <select name="branchId" required defaultValue={branches[0]?.id ?? ""} className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-normal">
            {branches.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-stone-700">
          Supplier invoice number
          <input name="supplierInvoiceNumber" maxLength={120} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Invoice date
          <input name="invoiceDate" type="date" defaultValue={today} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Due date (optional)
          <input name="dueDate" type="date" className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Invoice attachment/reference (optional)
          <input name="attachmentReference" maxLength={2048} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
        </label>
      </section>

      <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-stone-900">Purchase lines</h2>
          <button
            type="button"
            onClick={() => setLines((current) => [
              ...current,
              { key: lineCounter.current++, query: "", quantity: "1", unitRate: "" },
            ])}
            className="rounded-lg border border-emerald-800 px-3 py-2 text-sm font-semibold text-emerald-900"
          >
            Add line
          </button>
        </div>
        <datalist id={`${listId}-variants`}>
          {variants.map(({ id, label }) => <option key={id} value={label} />)}
        </datalist>
        {lines.map((line, index) => {
          const variant = variants.find(({ label }) => label === line.query);
          return (
            <div key={line.key} className="grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-[minmax(0,2fr)_100px_minmax(130px,1fr)_auto]">
              <label className="text-sm font-medium text-stone-700">
                Product / variant
                <input
                  list={`${listId}-variants`}
                  value={line.query}
                  onChange={(event) => updateLine(line.key, { query: event.target.value })}
                  placeholder="Search product, variant or SKU"
                  required
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
                />
                <input type="hidden" name="productId" value={variant?.productId ?? ""} />
                <input type="hidden" name="variantId" value={variant?.id ?? ""} />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Quantity
                <input name="quantity" type="number" min="1" step="1" value={line.quantity} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Rate per unit (NPR)
                <input name="unitRate" type="number" min="0" max="9999999999.9999" step="0.0001" value={line.unitRate} onChange={(event) => updateLine(line.key, { unitRate: event.target.value })} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
              </label>
              {lines.length > 1 ? (
                <button type="button" aria-label={`Remove line ${index + 1}`} onClick={() => setLines((current) => current.filter(({ key }) => key !== line.key))} className="self-end rounded-lg px-3 py-2 text-sm text-rose-800 hover:bg-rose-50">
                  Remove
                </button>
              ) : null}
            </div>
          );
        })}
        <div className="grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-3">
          <label className="text-sm font-medium text-stone-700">
            Discount (NPR)
            <input name="discount" type="number" min="0" max="9999999999.9999" step="0.0001" value={discount} onChange={(event) => setDiscount(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
          </label>
          <label className="text-sm font-medium text-stone-700">
            Additional charges (NPR)
            <input name="additionalCharges" type="number" min="0" max="9999999999.9999" step="0.0001" value={charges} onChange={(event) => setCharges(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
          </label>
          <div className="rounded-lg bg-emerald-50 p-3 text-sm text-stone-700">
            <p>Subtotal: <strong>{formatNpr(subtotalTicks)}</strong></p>
            <p className="mt-1">Purchase total: <strong>{formatNpr(finalTotal)}</strong></p>
            <p className="mt-1 text-xs text-stone-600">Totals are recalculated and validated on the server.</p>
          </div>
        </div>
        <label className="block text-sm font-medium text-stone-700">
          Remarks
          <textarea name="remarks" rows={2} maxLength={2000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal" />
        </label>
      </section>
      <button className="rounded-lg bg-emerald-800 px-5 py-3 text-sm font-semibold text-white">
        Save draft purchase
      </button>
    </form>
  );
}
