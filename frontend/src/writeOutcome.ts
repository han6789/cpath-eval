// A failed response is not proof that a write was rolled back. Never retry automatically.
export function isUncertainWrite(error: unknown) {
  const e = error as { status?: number; outcomeUnknown?: boolean } | null;
  return e?.outcomeUnknown === true || e?.status === 0 || e?.status === 408 || e?.status === 504;
}
