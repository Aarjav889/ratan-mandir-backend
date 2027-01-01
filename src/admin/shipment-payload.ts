export interface ParcelSize {
  weight: number; // kg
  length: number; // cm
  breadth: number;
  height: number;
}

interface ShipmentOrder {
  orderNumber: number;
  createdAt: Date;
  totalAmount: unknown;
  discountAmount: unknown;
  paymentEmail: string | null;
  customer: { name: string; email: string | null } | null;
  shippingAddress: { line1: string; line2: string | null; city: string; state: string; pincode: string; phone: string };
  items: {
    productId: string;
    variantId: string | null;
    quantity: number;
    priceAtPurchase: unknown;
    product: { name: string; hsnCode: string | null };
    variant: { label: string } | null;
  }[];
}

/** Shiprocket "create adhoc order" body for a paid order. */
export function shipmentPayload(order: ShipmentOrder, size: ParcelSize, pickupLocation: string, fallbackEmail: string) {
  const address = order.shippingAddress;
  const [first, ...rest] = (order.customer?.name ?? "Customer").trim().split(/\s+/);
  const skus = new Map<string, number>();
  return {
    // Our order number, so the tracking webhook can match it back.
    order_id: String(order.orderNumber),
    // Shiprocket expects "yyyy-mm-dd hh:mm" in Indian time.
    order_date: new Date(order.createdAt.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " "),
    pickup_location: pickupLocation,
    billing_customer_name: first,
    billing_last_name: rest.join(" "),
    billing_address: address.line1,
    billing_address_2: address.line2 ?? "",
    billing_city: address.city,
    billing_pincode: address.pincode,
    billing_state: address.state,
    billing_country: "India",
    billing_email: order.customer?.email ?? order.paymentEmail ?? fallbackEmail,
    billing_phone: address.phone.replace(/\D/g, "").slice(-10),
    shipping_is_billing: true,
    order_items: order.items.map((item) => {
      // SKUs must be unique within an order (e.g. the same bead with and without Siddh).
      const base = item.variantId ?? item.productId;
      const seen = (skus.get(base) ?? 0) + 1;
      skus.set(base, seen);
      return {
        name: item.variant ? `${item.product.name} (${item.variant.label})` : item.product.name,
        sku: seen === 1 ? base : `${base}-${seen}`,
        units: item.quantity,
        selling_price: Number(item.priceAtPurchase),
        hsn: item.product.hsnCode ?? "",
      };
    }),
    payment_method: "Prepaid",
    total_discount: Number(order.discountAmount ?? 0),
    sub_total: Number(order.totalAmount),
    ...size,
  };
}
