export function brandAsset(file: string) {
  return `${import.meta.env.BASE_URL}brand/${file.replace(/^\//, "")}`;
}
