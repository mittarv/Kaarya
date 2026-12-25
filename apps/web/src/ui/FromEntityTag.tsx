/** Marks a record issued by an entity the person moved here from. Such records are read only. */
export default function FromEntityTag({ name }: { name?: string | null }) {
  return name ? <span className="people-tag is-muted">From {name}</span> : null;
}
