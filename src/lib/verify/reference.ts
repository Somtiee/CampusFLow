/**
 * Public record references (printed on issued documents). The final format is
 * fixed when the realm is deployed (Prompt 04); until then we only accept a
 * conservative character set so nothing unexpected reaches a lookup or a URL.
 */
const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{4,63}$/;

export function normaliseReference(value: string): string | null {
  const trimmed = value.trim().toUpperCase();
  return REFERENCE_PATTERN.test(trimmed) ? trimmed : null;
}
