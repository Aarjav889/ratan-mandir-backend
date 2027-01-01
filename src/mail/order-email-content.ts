export type ShippingStage = "shipped" | "out_for_delivery" | "delivery_failed" | "delivered";

export interface EmailOrder {
  orderNumber: number;
  totalAmount: unknown;
  courier: string | null;
  awb: string | null;
  customer: { name: string } | null;
  shippingAddress: { city: string; pincode: string } | null;
  items: { quantity: number; isFree: boolean; product: { name: string }; variant: { label: string } | null }[];
}

const SUPPORT = "Questions? Email support@ratanmandir.com or WhatsApp +91 79740 06858.";

const STAGES: Record<ShippingStage, { subject: string; line: string }> = {
  shipped: { subject: "has been shipped", line: "Your order is on its way." },
  out_for_delivery: { subject: "is out for delivery", line: "Your order is out for delivery today." },
  delivery_failed: {
    subject: "could not be delivered",
    line: "The courier could not deliver your order. Please contact us so we can help.",
  },
  delivered: { subject: "has been delivered", line: "Your order has been delivered. Thank you for shopping with us." },
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Builds the subject and both bodies. No stage = order confirmation. */
export function orderEmail(order: EmailOrder, stage?: ShippingStage, siteUrl?: string) {
  const subject = `Your Ratan Mandir order #${order.orderNumber} ${stage ? STAGES[stage].subject : "is confirmed"}`;
  const lines = [
    `Namaste ${order.customer?.name ?? "there"},`,
    stage ? STAGES[stage].line : "We have received your payment and your order is confirmed.",
    `Order #${order.orderNumber}`,
    ...order.items.map(
      (i) => `${i.quantity} x ${i.product.name}${i.variant ? ` (${i.variant.label})` : ""}${i.isFree ? " - free gift" : ""}`
    ),
    `Total: Rs. ${Number(order.totalAmount).toFixed(2)}`,
    // Only city and pincode: the email address is typed by hand and may be wrong.
    ...(order.shippingAddress ? [`Delivering to: ${order.shippingAddress.city} - ${order.shippingAddress.pincode}`] : []),
    ...(stage && order.awb ? [`Tracking number: ${order.awb}${order.courier ? ` (${order.courier})` : ""}`] : []),
    ...(siteUrl
      ? [`See your order: ${siteUrl.replace(/\/$/, "")}/account/orders (log in with the number or email you paid with)`]
      : []),
    SUPPORT,
  ];
  return {
    subject,
    text: lines.join("\n\n"),
    html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""),
  };
}
