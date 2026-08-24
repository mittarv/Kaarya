const DRAFT_KEY = "hrms_signup_draft";

export type SignupDraft = {
  email: string;
  organizationName: string;
};

export const readSignupDraft = (): SignupDraft | null => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SignupDraft>;
    return {
      email: typeof parsed.email === "string" ? parsed.email : "",
      organizationName: typeof parsed.organizationName === "string" ? parsed.organizationName : "",
    };
  } catch {
    return null;
  }
};

export const writeSignupDraft = (draft: SignupDraft) => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* ignore quota / private mode */
  }
};

export const clearSignupDraft = () => {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
};
