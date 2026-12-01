/** Keep the new entity ID when its separate leave-allowance request fails. */
export async function saveCreatedEntityAllowances(
  pendingId: string | null,
  createEntity: () => Promise<string>,
  rememberId: (id: string) => void,
  saveAllowances: (id: string) => Promise<void>,
): Promise<void> {
  let id = pendingId;
  if (!id) {
    id = await createEntity();
    rememberId(id);
  }
  await saveAllowances(id);
}
