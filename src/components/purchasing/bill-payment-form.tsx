"use client";

import { useId, useState } from "react";
import { recordPaymentAction } from "@/app/purchasing/actions";
import { ConfirmSubmitButton } from "@/components/inventory/confirm-submit-button";

export function BillPaymentForm({
  supplierId,
  branchId,
  purchaseId,
  maximum,
  idempotencyKey,
  today,
}: {
  supplierId: string;
  branchId: string;
  purchaseId: string;
  maximum: string;
  idempotencyKey: string;
  today: string;
}) {
  const methodListId = useId();
  const [amount, setAmount] = useState(maximum);
  return (
    <form action={recordPaymentAction} className="mt-4 grid gap-2 border-t border-stone-100 pt-4 sm:grid-cols-2 lg:grid-cols-6">
      <input type="hidden" name="supplierId" value={supplierId} />
      <input type="hidden" name="branchId" value={branchId} />
      <input type="hidden" name="purchaseId" value={purchaseId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input type="hidden" name="allocationAmount" value={amount} />
      <label className="text-xs font-medium text-stone-600">Payment amount (NPR)
        <input
          name="amount"
          type="number"
          min="0.0001"
          max={maximum}
          step="0.0001"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
        />
      </label>
      <label className="text-xs font-medium text-stone-600">Payment date
        <input type="date" name="paymentDate" defaultValue={today} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" />
      </label>
      <label className="text-xs font-medium text-stone-600">Method
        <input name="method" list={methodListId} defaultValue="Cash" maxLength={80} required className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" />
        <datalist id={methodListId}>
          <option value="Cash" /><option value="Bank transfer" /><option value="Other" />
        </datalist>
      </label>
      <label className="text-xs font-medium text-stone-600">Reference
        <input name="referenceNumber" maxLength={160} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" />
      </label>
      <label className="text-xs font-medium text-stone-600">Remarks
        <input name="remarks" maxLength={1000} className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" />
      </label>
      <ConfirmSubmitButton
        className="self-end rounded-lg bg-emerald-800 px-3 py-2 text-sm font-semibold text-white"
        confirmMessage={`Post this NPR ${amount || "0"} supplier payment to the selected bill?`}
      >
        Record payment
      </ConfirmSubmitButton>
    </form>
  );
}
