import { ApiError, getToken } from "./api";

type UploadLogoResponse = {
  success: true;
  data: { logoUrl: string };
  message?: string;
};

export async function uploadOrgLogo(file: File): Promise<string> {
  const body = await uploadLogoFile("/api/org/profile/logo", file);
  return body.data.logoUrl;
}

export async function uploadCompanyLogo(companyId: string, file: File): Promise<string> {
  const body = await uploadLogoFile(`/api/org/companies/${companyId}/logo`, file);
  return body.data.logoUrl;
}

async function uploadLogoFile(path: string, file: File): Promise<UploadLogoResponse> {
  const form = new FormData();
  form.append("logo", file, file.name || "logo.png");

  const headers = new Headers();
  headers.set("Cache-Control", "no-cache");
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const organizationId = localStorage.getItem("hrms_org");
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  let response: Response;
  try {
    response = await fetch(path, { method: "POST", body: form, headers, cache: "no-store" });
  } catch {
    throw new ApiError("Something went wrong. Please try again.", 0, "network_error");
  }

  let body: UploadLogoResponse | { success?: false; message?: string } = {
    success: true,
    data: { logoUrl: "" },
  };
  try {
    body = (await response.json()) as UploadLogoResponse | { success?: false; message?: string };
  } catch {
    body = {};
  }

  if (!response.ok) {
    const message =
      response.status >= 500
        ? "Something went wrong. Please try again."
        : ("message" in body && body.message) || "Could not save logo.";
    throw new ApiError(message, response.status);
  }

  return body as UploadLogoResponse;
}
