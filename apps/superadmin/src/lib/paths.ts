export const godPath = (section = "") => {
  const base = "/god";
  if (!section) return `${base}/`;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

export const orgPath = (slug: string, section = "") => {
  const base = `/${slug}`;
  if (!section) return base;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

export const appRoot = () => "";
