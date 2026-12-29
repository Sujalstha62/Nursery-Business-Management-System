import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  AuthError,
  requireAuthContext,
  UnauthenticatedError,
} from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const maxImageBytes = 5 * 1024 * 1024;
const noStore = { "Cache-Control": "no-store" };

function validImage(bytes: Uint8Array, mimeType: string) {
  if (mimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "jpg" : null;
  }
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every((byte, index) => bytes[index] === byte) ? "png" : null;
  }
  if (mimeType === "image/webp") {
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    return riff === "RIFF" && webp === "WEBP" ? "webp" : null;
  }
  return null;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers: noStore });
    }
    if (!host || originHost.toLowerCase() !== host.toLowerCase()) {
      return NextResponse.json({ error: "Cross-origin image uploads are not allowed." }, { status: 403, headers: noStore });
    }
  }

  let context;
  try {
    context = await requireAuthContext();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Sign in to upload an image." }, { status: 401, headers: noStore });
    }
    if (error instanceof AuthError) {
      return NextResponse.json({ error: "An active business profile is required." }, { status: 403, headers: noStore });
    }
    throw error;
  }

  if (!context.permissions.has("products.create") && !context.permissions.has("products.edit")) {
    return NextResponse.json({ error: "Product permission is required to upload images." }, { status: 403, headers: noStore });
  }

  const formData = await request.formData();
  const image = formData.get("image");
  if (!(image instanceof File) || image.size === 0 || image.size > maxImageBytes) {
    return NextResponse.json({ error: "Choose an image no larger than 5 MB." }, { status: 400, headers: noStore });
  }

  const bytes = new Uint8Array(await image.arrayBuffer());
  const extension = validImage(bytes, image.type);
  if (!extension) {
    return NextResponse.json({ error: "Use a valid JPEG, PNG, or WebP image." }, { status: 400, headers: noStore });
  }

  const path = `${context.businessId}/${randomUUID()}.${extension}`;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.storage
    .from("product-images")
    .upload(path, Buffer.from(bytes), {
      cacheControl: "31536000",
      contentType: image.type,
      upsert: false,
    });
  if (error) {
    console.error("product_image_upload_failed", { statusCode: error.statusCode });
    return NextResponse.json({ error: "Image storage is unavailable. Try again later." }, { status: 502, headers: noStore });
  }

  const { data: publicUrl } = supabase.storage.from("product-images").getPublicUrl(data.path);
  return NextResponse.json({ url: publicUrl.publicUrl }, { status: 201, headers: noStore });
}
