import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const setupSchema = z.object({
  setupToken: z.string().min(32),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(12),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
});

const EVERGREEN_BUSINESS_ID = "d0abf14a-a2a2-4d5d-91a7-3d1f3dfb6a11";

function safeTokenMatches(provided: string, expected: string) {
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  return providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer);
}

export async function POST(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const setupToken = process.env.OWNER_SETUP_TOKEN;

  if (!url || !serviceRoleKey || !setupToken) {
    return NextResponse.json(
      { error: "Server setup is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsed = setupSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid setup request." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!safeTokenMatches(parsed.data.setupToken, setupToken)) {
    return NextResponse.json(
      { error: "Invalid setup token." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const existingOwner = await prisma.userRole.count({
    where: {
      businessId: EVERGREEN_BUSINESS_ID,
      role: { key: "owner" },
    },
  });
  if (existingOwner > 0) {
    return NextResponse.json(
      { error: "Owner setup has already been completed." },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.auth.admin.createUser({
    email: parsed.data.email,
    password: parsed.data.password,
    email_confirm: true,
  });
  if (error || !data.user) {
    return NextResponse.json(
      { error: "Could not create the authentication account." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      const ownerRole = await tx.role.findUnique({
        where: {
          businessId_key: {
            businessId: EVERGREEN_BUSINESS_ID,
            key: "owner",
          },
        },
      });
      if (!ownerRole) throw new Error("OWNER_ROLE_MISSING");

      const branches = await tx.branch.findMany({
        where: { businessId: EVERGREEN_BUSINESS_ID, code: { in: ["A", "B"] }, isActive: true },
      });
      if (branches.length !== 2) throw new Error("OWNER_BRANCHES_MISSING");

      await tx.userProfile.create({
        data: {
          id: data.user.id,
          businessId: EVERGREEN_BUSINESS_ID,
          firstName: parsed.data.firstName,
          lastName: parsed.data.lastName,
          isActive: true,
        },
      });
      await tx.userRole.create({
        data: {
          businessId: EVERGREEN_BUSINESS_ID,
          userId: data.user.id,
          roleId: ownerRole.id,
        },
      });
      await tx.userBranchAssignment.createMany({
        data: branches.map((branch) => ({
          businessId: EVERGREEN_BUSINESS_ID,
          userId: data.user.id,
          branchId: branch.id,
        })),
        skipDuplicates: true,
      });
    });
  } catch {
    await admin.auth.admin.deleteUser(data.user.id);
    return NextResponse.json(
      { error: "Could not complete owner setup. The authentication account was removed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { created: true },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
