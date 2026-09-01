const foldName = (value?: string | null) => (value || "").trim().replace(/\s+/g, " ").toLowerCase();

const restIsOrgStyle = (parts: string[]) =>
  parts.length >= 2 &&
  parts.slice(1).every((part) => part === part.toUpperCase() && part.length > 1);

export const personDisplayName = (
  first?: string | null,
  last?: string | null,
  orgName?: string,
  fallback = "Person",
) => {
  const firstName = (first || "").trim();
  const lastName = (last || "").trim();
  if (lastName && orgName && foldName(lastName) === foldName(orgName)) {
    return firstName || fallback;
  }
  const parts = [firstName, lastName].filter(Boolean);
  if (restIsOrgStyle(parts)) {
    return firstName || fallback;
  }
  return parts.join(" ") || fallback;
};

export const shortDisplayName = (full?: string | null, orgName?: string, fallback = "Admin") => {
  const name = (full || "").trim().replace(/\s+/g, " ");
  if (!name) return fallback;
  if (orgName && foldName(name) === foldName(orgName)) {
    return fallback;
  }
  if (orgName && foldName(name).endsWith(` ${foldName(orgName)}`)) {
    return name.slice(0, name.length - orgName.trim().length).trim() || fallback;
  }
  const parts = name.split(" ");
  if (restIsOrgStyle(parts)) {
    return parts[0] || fallback;
  }
  return name;
};
