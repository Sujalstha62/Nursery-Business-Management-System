import { InventoryMovementType, Prisma, type PurchaseStatus } from "@prisma/client";
import { requireBranch, requirePermission, type AuthContext } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { applyInventoryMovement } from "@/lib/inventory/service";
import { calculateOutstandingAmount } from "@/lib/purchasing/balances";
import {
  allocatePurchaseCosts,
  PurchaseCostAllocationError,
} from "@/lib/purchasing/cost-allocation";

type Transaction = Prisma.TransactionClient;

export class PurchasingError extends Error {}

export type PurchaseDraftInput = {
  supplierId: string;
  branchId: string;
  supplierInvoiceNumber: string;
  invoiceDate: Date;
  dueDate: Date | null;
  discount: Prisma.Decimal;
  additionalCharges: Prisma.Decimal;
  attachmentReference: string | null;
  remarks: string | null;
  lines: Array<{
    productId: string;
    variantId: string;
    quantity: number;
    unitRate: Prisma.Decimal;
  }>;
};

export type PaymentInput = {
  supplierId: string;
  branchId: string;
  paymentDate: Date;
  amount: Prisma.Decimal;
  method: string;
  referenceNumber: string | null;
  remarks: string | null;
  idempotencyKey: string;
  allocations: Array<{ purchaseId: string; amount: Prisma.Decimal }>;
};

function assertMoney(value: Prisma.Decimal, field: string, allowZero = true) {
  if (!value.isFinite() || value.isNegative() || (!allowZero && value.isZero())) {
    throw new PurchasingError(`${field} must be ${allowZero ? "non-negative" : "greater than zero"}.`);
  }
  if (value.decimalPlaces() > 4 || value.greaterThan("9999999999.9999")) {
    throw new PurchasingError(`${field} exceeds the supported NPR precision or maximum.`);
  }
}

async function lockPurchase(tx: Transaction, businessId: string, purchaseId: string) {
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.purchases
    WHERE business_id = ${businessId}::uuid AND id = ${purchaseId}::uuid
    FOR UPDATE
  `;
}

async function lockedPurchase(
  tx: Transaction,
  context: AuthContext,
  purchaseId: string,
) {
  await lockPurchase(tx, context.businessId, purchaseId);
  const purchase = await tx.purchase.findFirst({
    where: { id: purchaseId, businessId: context.businessId },
    include: { supplier: true, lines: { orderBy: { lineNumber: "asc" } } },
  });
  if (!purchase) throw new PurchasingError("Purchase not found in the authenticated business.");
  requireBranch(context, purchase.branchId);
  return purchase;
}

export async function createPurchaseDraft(
  tx: Transaction,
  context: AuthContext,
  input: PurchaseDraftInput,
) {
  requirePermission(context, "purchases.create");
  requireBranch(context, input.branchId);
  const [branch, supplier] = await Promise.all([
    tx.branch.findFirst({
      where: { id: input.branchId, businessId: context.businessId, isActive: true },
      select: { id: true },
    }),
    tx.supplier.findFirst({
      where: { id: input.supplierId, businessId: context.businessId, isActive: true },
      select: { id: true },
    }),
  ]);
  if (!branch) throw new PurchasingError("Receiving branch is not active in this business.");
  if (!supplier) throw new PurchasingError("Active supplier was not found in this business.");
  if (!input.supplierInvoiceNumber.trim()) throw new PurchasingError("Supplier invoice number is required.");
  if (new Set(input.lines.map(({ variantId }) => variantId)).size !== input.lines.length) {
    throw new PurchasingError("A variant can appear only once on a purchase.");
  }
  if (input.lines.some(({ quantity }) =>
    !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 2_147_483_647,
  )) {
    throw new PurchasingError("Purchase quantities must be positive whole numbers within the inventory limit.");
  }
  assertMoney(input.discount, "Discount");
  assertMoney(input.additionalCharges, "Additional charges");
  for (const { unitRate } of input.lines) assertMoney(unitRate, "Purchase rate");
  let allocation: ReturnType<typeof allocatePurchaseCosts>;
  try {
    allocation = allocatePurchaseCosts(input.lines, input.discount, input.additionalCharges);
  } catch (error) {
    if (error instanceof PurchaseCostAllocationError) {
      throw new PurchasingError(error.message);
    }
    throw error;
  }
  assertMoney(allocation.subtotal, "Purchase subtotal");
  assertMoney(allocation.total, "Purchase total");
  for (const line of allocation.lines) {
    assertMoney(line.lineSubtotal, "Line subtotal");
    assertMoney(line.landedLineTotal, "Landed line total");
    assertMoney(line.landedUnitCost, "Landed unit cost");
  }

  const variantIds = input.lines.map(({ variantId }) => variantId);
  const activeVariants = await tx.productVariant.findMany({
    where: {
      businessId: context.businessId,
      id: { in: variantIds },
      isActive: true,
      product: { isActive: true },
    },
    select: { id: true, productId: true },
  });
  if (
    activeVariants.length !== input.lines.length
    || input.lines.some((line) =>
      !activeVariants.some((variant) =>
        variant.id === line.variantId && variant.productId === line.productId,
      ),
    )
  ) {
    throw new PurchasingError("Every purchase line must reference an active product and matching variant in this business.");
  }

  const invoiceNumber = input.supplierInvoiceNumber.trim();
  const purchase = await tx.purchase.create({
    data: {
      businessId: context.businessId,
      supplierId: supplier.id,
      branchId: branch.id,
      createdById: context.userId,
      supplierInvoiceNumber: invoiceNumber,
      invoiceNumberNormalized: invoiceNumber.toLocaleLowerCase("en"),
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      status: "DRAFT",
      subtotal: allocation.subtotal,
      discount: input.discount,
      additionalCharges: input.additionalCharges,
      total: allocation.total,
      attachmentReference: input.attachmentReference,
      remarks: input.remarks,
      lines: {
        create: input.lines.map((line, index) => ({
          businessId: context.businessId,
          lineNumber: index + 1,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          unitRate: line.unitRate,
          lineSubtotal: allocation.lines[index].lineSubtotal,
          allocatedDiscount: allocation.lines[index].allocatedDiscount,
          allocatedCharges: allocation.lines[index].allocatedCharges,
          landedLineTotal: allocation.lines[index].landedLineTotal,
        })),
      },
    },
  });
  await writeAuditLog(context, {
    action: "purchases.create",
    entityType: "purchase",
    entityId: purchase.id,
    branchId: purchase.branchId,
    metadata: {
      supplierId: purchase.supplierId,
      invoiceNumber: purchase.supplierInvoiceNumber,
      total: purchase.total.toString(),
      lineCount: input.lines.length.toString(),
    },
  }, tx);
  return purchase;
}

export async function submitPurchase(tx: Transaction, context: AuthContext, purchaseId: string) {
  requirePermission(context, "purchases.submit");
  const purchase = await lockedPurchase(tx, context, purchaseId);
  if (purchase.status !== "DRAFT") throw new PurchasingError("Only draft purchases can be submitted.");
  if (!purchase.supplier.isActive) throw new PurchasingError("Inactive suppliers cannot be used for new purchases.");
  const updated = await tx.purchase.update({
    where: { id: purchase.id },
    data: {
      status: "SUBMITTED",
      submittedById: context.userId,
      submittedAt: new Date(),
    },
  });
  await writeAuditLog(context, {
    action: "purchases.submit",
    entityType: "purchase",
    entityId: purchase.id,
    branchId: purchase.branchId,
  }, tx);
  return updated;
}

export async function decidePurchase(
  tx: Transaction,
  context: AuthContext,
  purchaseId: string,
  decision: "approve" | "reject",
  reason?: string,
) {
  requirePermission(context, "purchases.approve");
  const purchase = await lockedPurchase(tx, context, purchaseId);
  if (purchase.status !== "SUBMITTED") {
    throw new PurchasingError("Only submitted purchases can be approved or rejected.");
  }
  if (decision === "reject" && !reason?.trim()) {
    throw new PurchasingError("A reason is required to reject a purchase.");
  }
  const now = new Date();
  const updated = await tx.purchase.update({
    where: { id: purchase.id },
    data: decision === "approve"
      ? { status: "APPROVED", approvedById: context.userId, approvedAt: now }
      : {
        status: "REJECTED",
        rejectedById: context.userId,
        rejectedAt: now,
        rejectionReason: reason!.trim(),
      },
  });
  await writeAuditLog(context, {
    action: decision === "approve" ? "purchases.approve" : "purchases.reject",
    entityType: "purchase",
    entityId: purchase.id,
    branchId: purchase.branchId,
    metadata: decision === "reject" ? { reason: reason!.trim() } : undefined,
  }, tx);
  return updated;
}

export async function receivePurchase(
  tx: Transaction,
  context: AuthContext,
  purchaseId: string,
) {
  requirePermission(context, "purchases.receive");
  const purchase = await lockedPurchase(tx, context, purchaseId);
  if (purchase.status !== "APPROVED") {
    throw new PurchasingError("Only approved purchases can be received, and each purchase can be received once.");
  }
  if (!purchase.lines.length) throw new PurchasingError("A purchase without lines cannot be received.");
  const totalLineValue = purchase.lines.reduce(
    (total, line) => total.plus(line.landedLineTotal),
    new Prisma.Decimal(0),
  );
  if (!totalLineValue.equals(purchase.total)) {
    throw new PurchasingError("Purchase line landed costs do not reconcile with the bill total.");
  }

  const idempotencyKey = `purchase:${purchase.id}:receipt`;
  const receipt = await tx.purchaseReceipt.create({
    data: {
      businessId: context.businessId,
      purchaseId: purchase.id,
      receivedById: context.userId,
      idempotencyKey,
    },
  });
  for (const line of purchase.lines) {
    const landedUnitCost = line.landedLineTotal
      .div(line.quantity)
      .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
    await applyInventoryMovement(tx, context, {
      branchId: purchase.branchId,
      productId: line.productId,
      variantId: line.variantId,
      type: InventoryMovementType.PURCHASE_RECEIPT,
      quantityChange: line.quantity,
      unitCost: landedUnitCost,
      reason: `Purchase receipt ${purchase.supplierInvoiceNumber}`,
      sourceType: "purchase",
      sourceId: purchase.id,
      idempotencyKey: `${idempotencyKey}:${line.id}`,
      originalAt: new Date(),
    });
    await tx.purchaseReceiptLine.create({
      data: {
        businessId: context.businessId,
        purchaseId: purchase.id,
        receiptId: receipt.id,
        purchaseLineId: line.id,
        receivedQuantity: line.quantity,
      },
    });
  }
  await tx.purchasePayable.create({
    data: {
      businessId: context.businessId,
      purchaseId: purchase.id,
      amount: purchase.total,
    },
  });
  await tx.purchase.update({
    where: { id: purchase.id },
    data: { status: "RECEIVED" },
  });
  await writeAuditLog(context, {
    action: "purchases.receive",
    entityType: "purchase",
    entityId: purchase.id,
    branchId: purchase.branchId,
    metadata: {
      receiptId: receipt.id,
      total: purchase.total.toString(),
      lineCount: purchase.lines.length.toString(),
    },
  }, tx);
  return receipt;
}

export async function correctReceivedPurchase(
  tx: Transaction,
  context: AuthContext,
  purchaseId: string,
  reason: string,
) {
  requirePermission(context, "purchases.correct");
  if (!reason.trim()) throw new PurchasingError("A correction reason is required.");
  const purchase = await lockedPurchase(tx, context, purchaseId);
  if (purchase.status !== "RECEIVED") throw new PurchasingError("Only received purchases can be corrected.");
  const activeAllocations = await tx.supplierPaymentAllocation.findMany({
    where: {
      businessId: context.businessId,
      purchaseId: purchase.id,
      payment: { reversal: null },
    },
    select: { id: true },
    take: 1,
  });
  if (activeAllocations.length) {
    throw new PurchasingError("Reverse all supplier payments allocated to this bill before correcting it.");
  }
  const correction = await tx.purchaseCorrection.create({
    data: {
      businessId: context.businessId,
      purchaseId: purchase.id,
      correctedById: context.userId,
      reason: reason.trim(),
    },
  });
  for (const line of purchase.lines) {
    const receiptLine = await tx.purchaseReceiptLine.findFirst({
      where: {
        businessId: context.businessId,
        purchaseId: purchase.id,
        purchaseLineId: line.id,
      },
    });
    if (!receiptLine) throw new PurchasingError("Purchase receipt history is incomplete; correction was not applied.");
    await applyInventoryMovement(tx, context, {
      branchId: purchase.branchId,
      productId: line.productId,
      variantId: line.variantId,
      type: InventoryMovementType.REVERSAL,
      quantityChange: -receiptLine.receivedQuantity,
      reason: `Purchase correction: ${reason.trim()}`,
      sourceType: "purchase_correction",
      sourceId: correction.id,
      idempotencyKey: `purchase-correction:${correction.id}:${line.id}`,
      originalAt: new Date(),
    });
  }
  await tx.purchase.update({
    where: { id: purchase.id },
    data: { status: "CORRECTED" },
  });
  await writeAuditLog(context, {
    action: "purchases.correct",
    entityType: "purchase",
    entityId: purchase.id,
    branchId: purchase.branchId,
    metadata: { correctionId: correction.id, reason: reason.trim() },
  }, tx);
  return correction;
}

async function lockSupplierBills(
  tx: Transaction,
  context: AuthContext,
  purchaseIds: string[],
) {
  for (const purchaseId of [...new Set(purchaseIds)].sort()) {
    await lockPurchase(tx, context.businessId, purchaseId);
  }
}

export async function recordSupplierPayment(
  tx: Transaction,
  context: AuthContext,
  input: PaymentInput,
) {
  requirePermission(context, "supplier_payments.record");
  requireBranch(context, input.branchId);
  assertMoney(input.amount, "Payment amount", false);
  if (!input.idempotencyKey.trim()) throw new PurchasingError("Payment idempotency key is required.");
  if (!input.allocations.length) throw new PurchasingError("Allocate the payment to at least one purchase bill.");
  for (const { amount } of input.allocations) {
    assertMoney(amount, "Payment allocation", false);
  }
  if (new Set(input.allocations.map(({ purchaseId }) => purchaseId)).size !== input.allocations.length) {
    throw new PurchasingError("A payment can have only one allocation per purchase bill.");
  }
  const allocationTotal = input.allocations.reduce(
    (total, allocation) => total.plus(allocation.amount),
    new Prisma.Decimal(0),
  );
  if (!allocationTotal.equals(input.amount)) {
    throw new PurchasingError("The payment must be fully allocated to purchase bills.");
  }

  await tx.$queryRaw<Array<{ locked: number }>>`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`${context.businessId}:${input.idempotencyKey}`}, 0)
    )
  `;
  const replay = await tx.supplierPayment.findFirst({
    where: { businessId: context.businessId, idempotencyKey: input.idempotencyKey },
    include: { allocations: true },
  });
  if (replay) {
    const matches = replay.supplierId === input.supplierId
      && replay.branchId === input.branchId
      && replay.paymentDate.getTime() === input.paymentDate.getTime()
      && replay.amount.equals(input.amount)
      && replay.method === input.method
      && replay.referenceNumber === input.referenceNumber
      && replay.remarks === input.remarks
      && replay.allocations.length === input.allocations.length
      && replay.allocations.every((allocation) =>
        input.allocations.some((candidate) =>
          candidate.purchaseId === allocation.purchaseId && candidate.amount.equals(allocation.amount),
        ),
      );
    if (!matches) throw new PurchasingError("Payment idempotency key was already used for different payment details.");
    return replay;
  }

  await lockSupplierBills(tx, context, input.allocations.map(({ purchaseId }) => purchaseId));
  const supplier = await tx.supplier.findFirst({
    where: { id: input.supplierId, businessId: context.businessId },
    select: { id: true },
  });
  if (!supplier) throw new PurchasingError("Supplier not found in the authenticated business.");
  const purchases = await tx.purchase.findMany({
    where: {
      businessId: context.businessId,
      supplierId: input.supplierId,
      id: { in: input.allocations.map(({ purchaseId }) => purchaseId) },
      status: "RECEIVED",
    },
    include: { payable: true },
  });
  if (purchases.length !== input.allocations.length) {
    throw new PurchasingError("Every payment allocation must reference a received bill from this supplier.");
  }
  let totalOutstanding = new Prisma.Decimal(0);
  for (const purchase of purchases) {
    requireBranch(context, purchase.branchId);
    if (purchase.branchId !== input.branchId) {
      throw new PurchasingError("Payment allocations must be for purchase bills from the payment branch.");
    }
    if (!purchase.payable) throw new PurchasingError("Received bill is missing its payable record.");
    const allocations = await tx.supplierPaymentAllocation.findMany({
      where: {
        businessId: context.businessId,
        purchaseId: purchase.id,
      },
      include: { payment: { select: { reversal: true } } },
    });
    let outstanding: Prisma.Decimal;
    try {
      outstanding = calculateOutstandingAmount(
        purchase.payable.amount,
        allocations.map(({ amount, payment }) => ({
          amount,
          isReversed: payment.reversal !== null,
        })),
      );
    } catch (error) {
      if (error instanceof Error) throw new PurchasingError(error.message);
      throw error;
    }
    totalOutstanding = totalOutstanding.plus(outstanding);
    const requested = input.allocations.find(({ purchaseId }) => purchaseId === purchase.id)!.amount;
    if (requested.greaterThan(outstanding)) {
      throw new PurchasingError(`Payment allocation exceeds the outstanding balance for invoice ${purchase.supplierInvoiceNumber}.`);
    }
  }
  if (input.amount.greaterThan(totalOutstanding)) {
    throw new PurchasingError("Payment cannot exceed the supplier's total outstanding payable.");
  }

  const payment = await tx.supplierPayment.create({
    data: {
      businessId: context.businessId,
      supplierId: input.supplierId,
      branchId: input.branchId,
      recordedById: context.userId,
      paymentDate: input.paymentDate,
      amount: input.amount,
      method: input.method.trim(),
      referenceNumber: input.referenceNumber,
      remarks: input.remarks,
      idempotencyKey: input.idempotencyKey,
      allocations: {
        create: input.allocations.map(({ purchaseId, amount }) => ({
          businessId: context.businessId,
          supplierId: input.supplierId,
          branchId: input.branchId,
          purchaseId,
          amount,
        })),
      },
    },
  });
  await writeAuditLog(context, {
    action: "supplier_payments.record",
    entityType: "supplier_payment",
    entityId: payment.id,
    branchId: payment.branchId,
    metadata: {
      supplierId: payment.supplierId,
      amount: payment.amount.toString(),
      allocationCount: input.allocations.length.toString(),
    },
  }, tx);
  return payment;
}

export async function reverseSupplierPayment(
  tx: Transaction,
  context: AuthContext,
  paymentId: string,
  reason: string,
) {
  requirePermission(context, "supplier_payments.reverse");
  if (!reason.trim()) throw new PurchasingError("A payment reversal reason is required.");
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.supplier_payments
    WHERE business_id = ${context.businessId}::uuid AND id = ${paymentId}::uuid
    FOR UPDATE
  `;
  const payment = await tx.supplierPayment.findFirst({
    where: { id: paymentId, businessId: context.businessId },
    include: { reversal: true },
  });
  if (!payment) throw new PurchasingError("Supplier payment not found in the authenticated business.");
  requireBranch(context, payment.branchId);
  if (payment.reversal) throw new PurchasingError("This supplier payment has already been reversed.");
  const reversal = await tx.supplierPaymentReversal.create({
    data: {
      businessId: context.businessId,
      paymentId: payment.id,
      reversedById: context.userId,
      reason: reason.trim(),
    },
  });
  await writeAuditLog(context, {
    action: "supplier_payments.reverse",
    entityType: "supplier_payment",
    entityId: payment.id,
    branchId: payment.branchId,
    metadata: { reversalId: reversal.id, reason: reason.trim() },
  }, tx);
  return reversal;
}

export function isPurchaseStatus(status: string): status is PurchaseStatus {
  return ["DRAFT", "SUBMITTED", "APPROVED", "RECEIVED", "REJECTED", "CORRECTED"].includes(status);
}
