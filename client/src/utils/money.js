const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹11,70,326 */
export const rupees = (n) => `${n < 0 ? '-' : ''}₹${whole.format(Math.abs(n))}`;
/** The same with a plus for a gain. */
export const signedRupees = (n) => (Math.round(n) > 0 ? '+' : '') + rupees(n);
export const signedPct = (n, digits = 2) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;

const exact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ₹2,572.50, for one share or one trade. */
export const price = (n) => `${n < 0 ? '-' : ''}₹${exact.format(Math.abs(n))}`;
export const signedPrice = (n) => (n > 0 ? '+' : '') + price(n);
