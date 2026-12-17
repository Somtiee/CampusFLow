import type { NextRequest } from "next/server";
import { handleUploadDocument } from "@/lib/auth/documents";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/**
 * Uploads a private document.
 * multipart: file, purpose, applicationId?, serviceCode?, requirementCode?
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const purpose = form?.get("purpose");
  const applicationId = form?.get("applicationId");
  const serviceCode = form?.get("serviceCode");
  const requirementCode = form?.get("requirementCode");
  return runHandler(() =>
    handleUploadDocument(getAuthDeps(), requestContext(request), {
      purpose: typeof purpose === "string" ? purpose : null,
      applicationId: typeof applicationId === "string" && applicationId ? applicationId : null,
      serviceCode: typeof serviceCode === "string" && serviceCode ? serviceCode : null,
      requirementCode: typeof requirementCode === "string" && requirementCode ? requirementCode : null,
      file:
        file instanceof File
          ? { name: file.name, size: file.size, bytes: async () => new Uint8Array(await file.arrayBuffer()) }
          : null,
    }),
  );
}
