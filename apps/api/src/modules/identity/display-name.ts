export const splitDisplayName = (name: string | null | undefined, email: string) => {
  const trimmed = name?.trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/);
    return {
      firstName: parts[0] || "Organization",
      lastName: parts.slice(1).join(" ") || "Admin",
    };
  }
  const local = email.split("@")[0] || "admin";
  const bits = local.split(/[._-]+/).filter(Boolean);
  const title = (value: string) => value.replace(/^\w/, (char) => char.toUpperCase());
  return {
    firstName: title(bits[0] || "Organization"),
    lastName: bits.slice(1).join(" ") || "Admin",
  };
};

export const placeholderNameFromEmail = (email: string) => {
  const local = email.split("@")[0] || "Member";
  const bits = local.split(/[._-]+/).filter(Boolean);
  const title = (value: string) => value.replace(/^\w/, (char) => char.toUpperCase());
  return {
    firstName: title(bits[0] || "Team"),
    lastName: bits.slice(1).join(" ") || "Member",
  };
};
