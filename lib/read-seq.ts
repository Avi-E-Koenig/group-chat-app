/** The `{ seq }` in a request that says how far someone has read. Null when it makes no sense. */
export async function readSeq(request: Request): Promise<number | null> {
  const body: unknown = await request.json().catch(() => null);
  const seq = typeof body === "object" && body !== null && "seq" in body ? body.seq : null;
  return typeof seq === "number" && Number.isInteger(seq) && seq >= 1 && seq <= 2 ** 31 - 1 ? seq : null;
}
