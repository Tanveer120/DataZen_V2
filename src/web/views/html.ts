import Html from "@kitajs/html";

/**
 * Explicitly escape untrusted text before interpolating into @kitajs/html JSX body.
 * (@kitajs/html escapes attributes automatically, but NOT JSX children/body text.)
 */
export function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return Html.escapeHtml(String(value));
}
