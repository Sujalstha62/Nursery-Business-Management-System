import { login } from "@/app/login/actions";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const message =
    params.error === "credentials"
      ? "The email or password is incorrect."
      : params.error === "invalid"
        ? "Enter a valid email and a password of at least 8 characters."
        : params.error === "config"
          ? "Authentication is not configured. Contact an administrator."
          : params.error === "account"
            ? "This account is not authorised to access the application."
            : params.error === "inactive"
              ? "This account is inactive."
        : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <section className="w-full max-w-md rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-8">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-700">Evergreen</p>
          <h1 className="mt-2 text-2xl font-semibold text-stone-950">Sign in</h1>
          <p className="mt-2 text-sm text-stone-600">Use your authorised employee account.</p>
        </div>
        {message ? (
          <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {message}
          </p>
        ) : null}
        <form action={login} className="space-y-5">
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium text-stone-800">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required
              className="w-full rounded-lg border border-stone-300 px-3 py-2.5 text-stone-950 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
          </div>
          <div>
            <label htmlFor="password" className="mb-2 block text-sm font-medium text-stone-800">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required
              className="w-full rounded-lg border border-stone-300 px-3 py-2.5 text-stone-950 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100" />
          </div>
          <button type="submit"
            className="w-full rounded-lg bg-emerald-800 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:ring-offset-2">
            Sign in
          </button>
        </form>
      </section>
    </main>
  );
}
