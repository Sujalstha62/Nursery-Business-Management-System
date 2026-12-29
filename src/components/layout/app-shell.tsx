"use client";

import Link from "next/link";
import { LogoutButton } from "@/components/auth/logout-button";

const navigation = [
  { label: "Dashboard", href: "/dashboard", permission: null },
  { label: "Product Catalogue", href: "/inventory/products", permission: "products.view" },
  { label: "Inventory / Warehouse", href: "/inventory", permission: "inventory.view" },
  { label: "Stock Movements", href: "/inventory/movements", permission: "inventory.movements.view" },
  { label: "Stock Adjustments", href: "/inventory/adjustments", permission: "inventory.adjust" },
  { label: "Stocktaking", href: "/inventory/stocktaking", permission: "inventory.stocktake" },
  { label: "Internal Production", href: "/inventory/production", permission: "inventory.production.create" },
  { label: "Low Stock", href: "/inventory/low-stock", permission: "inventory.view" },
  { label: "Purchases", href: "/purchasing", permission: "purchases.view" },
  { label: "New Purchase", href: "/purchasing/new", permission: "purchases.create" },
  { label: "Suppliers", href: "/purchasing/suppliers", permission: "suppliers.view" },
  { label: "Supplier Dues", href: "/purchasing/dues", permission: "supplier_payments.view" },
  { label: "Supplier Payments", href: "/purchasing/payments", permission: "supplier_payments.view" },
] as const;

export function AppShell({
  children,
  email,
  permissions = [],
}: {
  children: React.ReactNode;
  email: string | null;
  permissions?: string[];
}) {
  const visibleNavigation = navigation.filter(({ permission }) =>
    permission === null || permissions.includes(permission) ||
    (permission === "inventory.adjust" && permissions.includes("inventory.adjust.approve")) ||
    (permission === "inventory.stocktake" && permissions.includes("inventory.stocktake.approve")),
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b border-emerald-100 bg-white px-4 py-4 lg:min-h-screen lg:border-b-0 lg:border-r">
        <Link href="/dashboard" className="block px-2 text-lg font-semibold text-emerald-900">
          Evergreen Nursery
        </Link>
        <nav aria-label="Main navigation" className="mt-4 flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {visibleNavigation.map(({ label, href }) => (
            <Link key={label} href={href}
              className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-stone-700 hover:bg-emerald-50 hover:text-emerald-900">
              {label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex h-16 items-center justify-between border-b border-emerald-100 bg-white px-4 sm:px-6">
          <p className="text-sm text-stone-600">{email ?? "Not signed in"}</p>
          {email ? (
            <LogoutButton />
          ) : null}
        </header>
        <main className="p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
