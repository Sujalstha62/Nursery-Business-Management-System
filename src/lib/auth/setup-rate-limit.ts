import { createHmac } from "node:crypto";
import { prisma } from "@/lib/prisma";

export async function consumeOwnerSetupAttempt(ip: string, secret: string) {
  const keyHash = createHmac("sha256", secret).update(ip).digest("hex");
  const records = await prisma.$queryRaw<Array<{ attempt_count: number }>>`
    INSERT INTO public.owner_setup_rate_limits AS current_limit
      (key_hash, window_started_at, attempt_count, updated_at)
    VALUES (${keyHash}, now(), 1, now())
    ON CONFLICT (key_hash) DO UPDATE SET
      attempt_count = CASE
        WHEN current_limit.window_started_at < now() - interval '15 minutes'
          THEN 1
        ELSE current_limit.attempt_count + 1
      END,
      window_started_at = CASE
        WHEN current_limit.window_started_at < now() - interval '15 minutes'
          THEN now()
        ELSE current_limit.window_started_at
      END,
      updated_at = now()
    RETURNING attempt_count
  `;
  return (records[0]?.attempt_count ?? 6) <= 5;
}
