/** Last 10 digits, so 0300…, 92300… and +92 300-… all compare equal. */
export function phoneDigits(p: string | null | undefined): string {
  return (p ?? "").replace(/\D/g, "").slice(-10);
}

/** True when the text holds a whole mobile number (03xx…, 3xx…, 923xx…). */
export function isFullPhone(p: string): boolean {
  const d = p.replace(/\D/g, "");
  if (d.startsWith("0092")) return d.length === 14;
  if (d.startsWith("92")) return d.length === 12;
  if (d.startsWith("0")) return d.length === 11;
  return d.length === 10;
}

/** Match a shop by name, shopkeeper, address or mobile number (any part of it). */
export function matchesShop(
  s: {
    shop_name?: string | null;
    shopkeeper_name?: string | null;
    shop_address?: string | null;
    shop_phone?: string | null;
  },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = [s.shop_name, s.shopkeeper_name, s.shop_address].filter(Boolean).join(" ").toLowerCase();
  if (q.split(/\s+/).every((w) => text.includes(w))) return true;
  // Only digits and phone punctuation: compare as a number.
  if (!/^[\d\s+()-]+$/.test(q)) return false;
  let digits = q.replace(/\D/g, "").replace(/^0092/, "");
  if (digits.length > 10 && digits.startsWith("92")) digits = digits.slice(2);
  digits = digits.replace(/^0/, "");
  return digits.length >= 3 && phoneDigits(s.shop_phone).includes(digits);
}
