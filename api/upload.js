// Lets the signed-in owner upload images, videos and PDFs straight from the browser to Vercel Blob.
import { handleUpload } from "@vercel/blob/client";
import { isOwner, json, fail } from "./_lib.js";

export async function POST(request) {
  try {
    const body = await request.json();
    // Only the token request comes from the browser; check it's the owner.
    if (body && body.type === "blob.generate-client-token" && !isOwner(request)) {
      return json({ error: "Please sign in again." }, 401);
    }
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("media/")) throw Object.assign(new Error("Invalid file path."), { status: 400 });
        return {
          allowedContentTypes: ["image/*", "video/*", "application/pdf"],
          maximumSizeInBytes: 20 * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
    });
    return json(result);
  } catch (e) {
    return fail(Object.assign(e, { status: e.status || 400 }));
  }
}
