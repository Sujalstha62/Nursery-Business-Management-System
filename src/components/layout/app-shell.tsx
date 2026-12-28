"use client";

import Link from "next/link";

const navigation = [
  ["Dashboard", "/dashboard"],
  ["Purchases", null],
  ["Sales", null],
  ["Warehouse", null],
  ["Finance", null],
  ["People", null],
  ["Reports", null],
  ["Settings", null],
] as const;

export function AppShell({
  children,
  email,
}: {
  children: React.ReactNode;
  email: string | null;
}) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b border-emerald-100 bg-white px-4 py-4 lg:min-h-screen lg:border-b-0 lg:border-r">
        <Link href="/dashboard" className="block px-2 text-lg font-semibold text-emerald-900">
          Evergreen Nursery
        </Link>
        <nav aria-label="Main navigation" className="mt-4 flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {navigation.map(([label, href]) =>
            href ? (
              <Link key={label} href={href}
                className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-stone-700 hover:bg-emerald-50 hover:text-emerald-900">
                {label}
              </Link>
            ) : (
              <span key={label} aria-disabled="true"
                className="cursor-not-allowed whitespace-nowrap rounded-lg px-3 py-2 text-sm text-stone-400">
                {label}
              </span>
            ),
          )}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex h-16 items-center justify-between border-b border-emerald-100 bg-white px-4 sm:px-6">
          <p className="text-sm text-stone-600">{email ?? "Not signed in"}</p>
          {email ? (
            <form action="/auth/logout" method="post">
              <button className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50" type="submit">
                Sign out
              </button>
            </form>
          ) : null}
        </header>
        <main className="p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
