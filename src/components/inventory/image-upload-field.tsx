"use client";

import { useState } from "react";

export function ImageUploadField({
  initialUrl = "",
  label = "Product image",
}: {
  initialUrl?: string;
  label?: string;
}) {
  const [imageUrl, setImageUrl] = useState(initialUrl);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMessage("Images must be 5 MB or smaller.");
      return;
    }
    setUploading(true);
    setMessage("Uploading image…");
    const formData = new FormData();
    formData.set("image", file);
    try {
      const response = await fetch("/api/inventory/image", { method: "POST", body: formData });
      const payload: unknown = await response.json();
      const url = payload && typeof payload === "object" && "url" in payload
        ? payload.url
        : undefined;
      if (!response.ok || typeof url !== "string") {
        const error = payload && typeof payload === "object" && "error" in payload &&
          typeof payload.error === "string" ? payload.error : "Image upload failed.";
        setMessage(error);
        return;
      }
      setImageUrl(url);
      setMessage("Image uploaded.");
    } catch {
      setMessage("Could not reach the image service. Try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <label className="block text-sm font-medium text-stone-700">
        {label}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={uploading}
          onChange={(event) => upload(event.target.files?.[0])}
          className="mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal file:mr-3 file:rounded file:border-0 file:bg-emerald-50 file:px-2 file:py-1 file:text-emerald-900"
        />
      </label>
      <input type="hidden" name="imageUrl" value={imageUrl} />
      <p aria-live="polite" className="mt-1 text-xs text-stone-500">
        {message || "JPEG, PNG, or WebP · 5 MB maximum"}
      </p>
      {imageUrl ? <a href={imageUrl} target="_blank" rel="noreferrer" className="text-xs text-emerald-800 underline">View current image</a> : null}
    </div>
  );
}
