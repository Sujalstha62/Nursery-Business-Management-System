"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAuthContext, requireBranch, requirePermission } from "@/lib/auth/context";
import { writeAuditLog } from "@/lib/audit";
import { withTenantTransaction } from "@/lib/tenant-db";
import {
  correctReceivedPurchase,
  createPurchaseDraft,
  decidePurchase,
  PurchasingError,
  receivePurchase,
  recordSupplierPayment,
  reverseSupplierPayment,
  submitPurchase,
} from "@/lib/purchasing/service";

const uuid = z.string().uuid();
const moneyString = z.string().regex(/^\d{1,10}(?:\.\d{1,4})?$/);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function value(formData: FormData, key: string) {
  const input = formData.get(key);
  return typeof input === "string" ? input.trim() : "";
}

function dateValue(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : date;
}

async function purchasingMutation(path: string, operation: () => Promise<unknown>) {
  try {
    await operation();
  } catch (error) {
    if (error instanceof PurchasingError) redirect(`${path}?error=workflow`);
    throw error;
  }
}

function refreshPurchasing() {
  for (const path of [
    "/purchasing",
    "/purchasing/suppliers",
    "/purchasing/dues",
    "/purchasing/payments",
  ]) {
    revalidatePath(path);
  }
}

export async function saveSupplier(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "suppliers.manage");
  const parsed = z.object({
    id: uuid.optional(),
    name: z.string().trim().min(1).max(160),
    phone: z.string().trim().max(80),
    address: z.string().trim().max(500),
    contactPerson: z.string().trim().max(160),
    remarks: z.string().trim().max(2000),
    isActive: z.boolean(),
  }).safeParse({
    id: value(formData, "id") || undefined,
    name: value(formData, "name"),
    phone: value(formData, "phone"),
    address: value(formData, "address"),
    contactPerson: value(formData, "contactPerson"),
    remarks: value(formData, "remarks"),
    isActive: formData.get("isActive") === "on",
  });
  if (!parsed.success) redirect("/purchasing/suppliers?error=validation");

  const { id, ...data } = parsed.data;
  try {
    await withTenantTransaction(context, async (tx) => {
      if (id) {
        const before = await tx.supplier.findFirst({
          where: { id, businessId: context.businessId },
        });
        if (!before) throw new PurchasingError("Supplier not found in the authenticated business.");
        const supplier = await tx.supplier.update({
          where: { id },
          data: {
            ...data,
            nameNormalized: data.name.toLocaleLowerCase("en"),
            phone: data.phone || null,
            address: data.address || null,
            contactPerson: data.contactPerson || null,
            remarks: data.remarks || null,
          },
        });
        await writeAuditLog(context, {
          action: "suppliers.update",
          entityType: "supplier",
          entityId: supplier.id,
          metadata: {
            before: {
              name: before.name,
              phone: before.phone,
              address: before.address,
              contactPerson: before.contactPerson,
              remarks: before.remarks,
              isActive: before.isActive,
            },
            after: {
              name: supplier.name,
              phone: supplier.phone,
              address: supplier.address,
              contactPerson: supplier.contactPerson,
              remarks: supplier.remarks,
              isActive: supplier.isActive,
            },
          },
        }, tx);
      } else {
        const supplier = await tx.supplier.create({
          data: {
            businessId: context.businessId,
            ...data,
            nameNormalized: data.name.toLocaleLowerCase("en"),
            phone: data.phone || null,
            address: data.address || null,
            contactPerson: data.contactPerson || null,
            remarks: data.remarks || null,
          },
        });
        await writeAuditLog(context, {
          action: "suppliers.create",
          entityType: "supplier",
          entityId: supplier.id,
          metadata: { name: supplier.name },
        }, tx);
      }
    });
  } catch (error) {
    if (error instanceof PurchasingError) redirect("/purchasing/suppliers?error=workflow");
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect("/purchasing/suppliers?error=duplicate");
    }
    throw error;
  }
  refreshPurchasing();
  redirect("/purchasing/suppliers");
}

export async function createPurchase(formData: FormData) {
  const context = await requireAuthContext();
  requirePermission(context, "purchases.create");
  const rawLines = ["productId", "variantId", "quantity", "unitRate"].map((key) =>
    formData.getAll(key).map((field) => typeof field === "string" ? field.trim() : ""),
  );
  const [productIds, variantIds, quantities, rates] = rawLines;
  const lines = productIds.map((productId, index) => ({
    productId,
    variantId: variantIds[index] ?? "",
    quantity: quantities[index] ?? "",
    unitRate: rates[index] ?? "",
  }));
  const parsed = z.object({
    supplierId: uuid,
    branchId: uuid,
    supplierInvoiceNumber: z.string().trim().min(1).max(120),
    invoiceDate: dateString,
    dueDate: dateString.or(z.literal("")),
    discount: moneyString,
    additionalCharges: moneyString,
    attachmentReference: z.string().trim().max(2048),
    remarks: z.string().trim().max(2000),
    lines: z.array(z.object({
      productId: uuid,
      variantId: uuid,
      quantity: z.string().regex(/^[1-9]\d{0,9}$/),
      unitRate: moneyString,
    })).min(1).max(100),
  }).safeParse({
    supplierId: value(formData, "supplierId"),
    branchId: value(formData, "branchId"),
    supplierInvoiceNumber: value(formData, "supplierInvoiceNumber"),
    invoiceDate: value(formData, "invoiceDate"),
    dueDate: value(formData, "dueDate"),
    discount: value(formData, "discount") || "0",
    additionalCharges: value(formData, "additionalCharges") || "0",
    attachmentReference: value(formData, "attachmentReference"),
    remarks: value(formData, "remarks"),
    lines,
  });
  if (!parsed.success) redirect("/purchasing/new?error=validation");
  const invoiceDate = dateValue(parsed.data.invoiceDate);
  const dueDate = parsed.data.dueDate ? dateValue(parsed.data.dueDate) : null;
  if (!invoiceDate || (parsed.data.dueDate && !dueDate)) {
    redirect("/purchasing/new?error=date");
  }

  let purchaseId = "";
  try {
    await purchasingMutation("/purchasing/new", () => withTenantTransaction(context, async (tx) => {
      requireBranch(context, parsed.data.branchId);
      const purchase = await createPurchaseDraft(tx, context, {
        supplierId: parsed.data.supplierId,
        branchId: parsed.data.branchId,
        supplierInvoiceNumber: parsed.data.supplierInvoiceNumber,
        invoiceDate,
        dueDate,
        discount: new Prisma.Decimal(parsed.data.discount),
        additionalCharges: new Prisma.Decimal(parsed.data.additionalCharges),
        attachmentReference: parsed.data.attachmentReference || null,
        remarks: parsed.data.remarks || null,
        lines: parsed.data.lines.map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          quantity: Number(line.quantity),
          unitRate: new Prisma.Decimal(line.unitRate),
        })),
      });
      purchaseId = purchase.id;
    }));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect("/purchasing/new?error=duplicate");
    }
    throw error;
  }
  refreshPurchasing();
  redirect(`/purchasing/${purchaseId}`);
}

export async function submitPurchaseAction(formData: FormData) {
  const context = await requireAuthContext();
  const parsed = uuid.safeParse(value(formData, "purchaseId"));
  if (!parsed.success) redirect("/purchasing?error=validation");
  await purchasingMutation(`/purchasing/${parsed.data}`, () =>
    withTenantTransaction(context, (tx) => submitPurchase(tx, context, parsed.data)),
  );
  refreshPurchasing();
  redirect(`/purchasing/${parsed.data}`);
}

export async function decidePurchaseAction(formData: FormData) {
  const context = await requireAuthContext();
  const parsed = z.object({
    purchaseId: uuid,
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(1000),
  }).safeParse({
    purchaseId: value(formData, "purchaseId"),
    decision: value(formData, "decision"),
    reason: value(formData, "reason"),
  });
  if (!parsed.success) redirect("/purchasing?error=validation");
  await purchasingMutation(`/purchasing/${parsed.data.purchaseId}`, () =>
    withTenantTransaction(context, (tx) =>
      decidePurchase(tx, context, parsed.data.purchaseId, parsed.data.decision, parsed.data.reason),
    ),
  );
  refreshPurchasing();
  redirect(`/purchasing/${parsed.data.purchaseId}`);
}

export async function receivePurchaseAction(formData: FormData) {
  const context = await requireAuthContext();
  const parsed = uuid.safeParse(value(formData, "purchaseId"));
  if (!parsed.success) redirect("/purchasing?error=validation");
  await purchasingMutation(`/purchasing/${parsed.data}`, () =>
    withTenantTransaction(context, (tx) => receivePurchase(tx, context, parsed.data)),
  );
  refreshPurchasing();
  redirect(`/purchasing/${parsed.data}`);
}

export async function correctPurchaseAction(formData: FormData) {
  const context = await requireAuthContext();
  const parsed = z.object({
    purchaseId: uuid,
    reason: z.string().trim().min(1).max(1000),
  }).safeParse({
    purchaseId: value(formData, "purchaseId"),
    reason: value(formData, "reason"),
  });
  if (!parsed.success) redirect("/purchasing?error=validation");
  await purchasingMutation(`/purchasing/${parsed.data.purchaseId}`, () =>
    withTenantTransaction(context, (tx) =>
      correctReceivedPurchase(tx, context, parsed.data.purchaseId, parsed.data.reason),
    ),
  );
  refreshPurchasing();
  redirect(`/purchasing/${parsed.data.purchaseId}`);
}

export async function recordPaymentAction(formData: FormData) {
  const context = await requireAuthContext();
  const purchaseIds = formData.getAll("purchaseId");
  const allocationAmounts = formData.getAll("allocationAmount");
  const parsed = z.object({
    supplierId: uuid,
    branchId: uuid,
    paymentDate: dateString,
    amount: moneyString,
    method: z.string().trim().min(1).max(80),
    referenceNumber: z.string().trim().max(160),
    remarks: z.string().trim().max(1000),
    idempotencyKey: uuid,
    purchaseIds: z.array(uuid).min(1).max(100),
    allocationAmounts: z.array(moneyString).min(1).max(100),
  }).safeParse({
    supplierId: value(formData, "supplierId"),
    branchId: value(formData, "branchId"),
    paymentDate: value(formData, "paymentDate"),
    amount: value(formData, "amount"),
    method: value(formData, "method"),
    referenceNumber: value(formData, "referenceNumber"),
    remarks: value(formData, "remarks"),
    idempotencyKey: value(formData, "idempotencyKey"),
    purchaseIds: purchaseIds.map((id) => typeof id === "string" ? id : ""),
    allocationAmounts: allocationAmounts.map((amount) =>
      typeof amount === "string" ? amount.trim() : "",
    ),
  });
  if (!parsed.success || parsed.data.purchaseIds.length !== parsed.data.allocationAmounts.length) {
    redirect("/purchasing/dues?error=validation");
  }
  const paymentDate = dateValue(parsed.data.paymentDate);
  if (!paymentDate) redirect("/purchasing/dues?error=date");
  await purchasingMutation("/purchasing/dues", () =>
    withTenantTransaction(context, (tx) => recordSupplierPayment(tx, context, {
      supplierId: parsed.data.supplierId,
      branchId: parsed.data.branchId,
      paymentDate,
      amount: new Prisma.Decimal(parsed.data.amount),
      method: parsed.data.method,
      referenceNumber: parsed.data.referenceNumber || null,
      remarks: parsed.data.remarks || null,
      idempotencyKey: parsed.data.idempotencyKey,
      allocations: parsed.data.purchaseIds.map((purchaseId, index) => ({
        purchaseId,
        amount: new Prisma.Decimal(parsed.data.allocationAmounts[index]),
      })),
    })),
  );
  refreshPurchasing();
  redirect("/purchasing/payments");
}

export async function reversePaymentAction(formData: FormData) {
  const context = await requireAuthContext();
  const parsed = z.object({
    paymentId: uuid,
    reason: z.string().trim().min(1).max(1000),
  }).safeParse({
    paymentId: value(formData, "paymentId"),
    reason: value(formData, "reason"),
  });
  if (!parsed.success) redirect("/purchasing/payments?error=validation");
  await purchasingMutation("/purchasing/payments", () =>
    withTenantTransaction(context, (tx) =>
      reverseSupplierPayment(tx, context, parsed.data.paymentId, parsed.data.reason),
    ),
  );
  refreshPurchasing();
  redirect("/purchasing/payments");
}

