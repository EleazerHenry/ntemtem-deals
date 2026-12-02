import "server-only";
import { after } from "next/server";
import { orderPath } from "@/lib/checkout";
import { arrivalWindow } from "@/lib/delivery";
import { emailConfigured, emailLogLinks, esc, layout, sendEmail, siteOrigin } from "@/lib/email";
import { formatGHS } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { site } from "@/lib/site";

// ============================================================
// Emails sent when an order is paid: a confirmation to the customer and a
// "new paid order" alert to the shop (ORDER_NOTIFY_EMAIL).
//
// Sent ONCE: settleTransaction() calls this only from the caller that flipped
// the payment to SUCCESS (an atomic update only one caller can win), so a
// webhook replay, a second callback or a page refresh never sends again, and
// unpaid/declined orders never get here.
// Never blocks or fails a payment: runs after the response, and every error is
// caught and logged.
// ============================================================

/** Queue the emails to go out after the response (or straight away outside a request, e.g. scripts). */
export function sendPaidOrderEmails(orderId: string) {
  try {
    after(() => notifyPaidOrder(orderId));
  } catch {
    void notifyPaidOrder(orderId);
  }
}

/** Load the order and send both emails. Never throws. */
export async function notifyPaidOrder(orderId: string) {
  try {
    if (!emailConfigured() && !emailLogLinks()) return;
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        guestName: true,
        guestEmail: true,
        guestPhone: true,
        deliveryCity: true,
        deliveryArea: true,
        deliveryLandmark: true,
        subtotal: true,
        deliveryFee: true,
        discountAmount: true,
        total: true,
        paymentStatus: true,
        payment: { select: { method: true, paidAt: true } },
        coupon: { select: { code: true } },
        items: {
          orderBy: { id: "asc" },
          select: { productName: true, variantName: true, price: true, quantity: true, product: { select: { deliveryEstimate: true } } },
        },
      },
    });
    if (!order || order.paymentStatus !== "PAID") return; // belt and braces: paid orders only

    const data = toEmailData(order);
    const sends: Promise<unknown>[] = [];
    if (order.guestEmail) sends.push(sendEmail({ to: order.guestEmail, ...orderConfirmationMessage(data) }));
    const shop = process.env.ORDER_NOTIFY_EMAIL?.trim();
    if (shop) sends.push(sendEmail({ to: shop, ...newOrderAlertMessage(data) }));
    const results = await Promise.allSettled(sends);
    for (const r of results) {
      if (r.status === "rejected" || (r.value as { sent?: boolean })?.sent === false) {
        console.error(`order emails: one email for ${order.orderNumber} wasn't sent`, r.status === "rejected" ? r.reason : "");
      }
    }
  } catch (error) {
    console.error("order emails failed", error);
  }
}

// ---- Content ----

type OrderEmailData = {
  orderNumber: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string;
  area: string;
  landmark: string | null;
  pickup: boolean;
  items: { name: string; variant: string | null; quantity: number; unit: number; lineTotal: number }[];
  subtotal: number;
  shipping: number;
  discount: number;
  couponCode: string | null;
  total: number;
  method: "MOMO" | "CARD" | null;
  /** "10-12 days" — the longest in the order */
  estimate: string;
  /** "14 Dec – 16 Dec", counted from payment */
  window: string | null;
  trackUrl: string;
  adminUrl: string;
};

const upper = (e: string) => Math.max(...(e.match(/\d+/g)?.map(Number) ?? [0]));

type LoadedOrder = {
  id: string;
  orderNumber: string;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  deliveryCity: string;
  deliveryArea: string;
  deliveryLandmark: string | null;
  subtotal: { toString(): string };
  deliveryFee: { toString(): string };
  discountAmount: { toString(): string };
  total: { toString(): string };
  payment: { method: "MOMO" | "CARD" | null; paidAt: Date | null } | null;
  coupon: { code: string } | null;
  items: { productName: string; variantName: string | null; price: { toString(): string }; quantity: number; product: { deliveryEstimate: string } | null }[];
};

export function toEmailData(o: LoadedOrder): OrderEmailData {
  const estimate = o.items
    .map((i) => i.product?.deliveryEstimate)
    .filter((e): e is string => !!e)
    .reduce<string>((best, e) => (upper(e) > upper(best) ? e : best), site.deliveryDays);
  const origin = siteOrigin();
  return {
    orderNumber: o.orderNumber,
    name: o.guestName || "there",
    email: o.guestEmail,
    phone: o.guestPhone,
    city: o.deliveryCity,
    area: o.deliveryArea,
    landmark: o.deliveryLandmark,
    pickup: o.deliveryArea === "Free pickup",
    items: o.items.map((i) => ({
      name: i.productName,
      variant: i.variantName,
      quantity: i.quantity,
      unit: Number(i.price.toString()),
      lineTotal: Number(i.price.toString()) * i.quantity,
    })),
    subtotal: Number(o.subtotal.toString()),
    shipping: Number(o.deliveryFee.toString()),
    discount: Number(o.discountAmount.toString()),
    couponCode: o.coupon?.code ?? null,
    total: Number(o.total.toString()),
    method: o.payment?.method ?? null,
    estimate,
    window: arrivalWindow(estimate, o.payment?.paidAt ?? new Date()),
    trackUrl: `${origin}${orderPath(o)}`,
    adminUrl: `${origin}/admin/orders/${o.orderNumber}`,
  };
}

const td = "padding:10px 0;border-bottom:1px solid #eee8e1;font-size:14px;vertical-align:top";

function itemsTable(d: OrderEmailData) {
  const rows = d.items
    .map(
      (i) => `<tr>
<td style="${td}"><strong>${esc(i.name)}</strong>${i.variant ? `<br><span style="color:#6b6460">${esc(i.variant)}</span>` : ""}<br><span style="color:#6b6460">${i.quantity} × ${formatGHS(i.unit)}</span></td>
<td style="${td};text-align:right;white-space:nowrap">${formatGHS(i.lineTotal)}</td></tr>`,
    )
    .join("");
  const sum = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:6px 0;font-size:${strong ? "16px" : "14px"};${strong ? "font-weight:700" : "color:#6b6460"}">${label}</td><td style="padding:6px 0;text-align:right;white-space:nowrap;font-size:${strong ? "16px" : "14px"};${strong ? "font-weight:700" : ""}">${value}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 0">${rows}
${sum("Subtotal", formatGHS(d.subtotal))}
${sum("Shipping", d.shipping === 0 ? "Free" : formatGHS(d.shipping))}
${d.discount > 0 ? sum(`Discount${d.couponCode ? ` (${esc(d.couponCode)})` : ""}`, `−${formatGHS(d.discount)}`) : ""}
${sum("Total paid", formatGHS(d.total), true)}
</table>`;
}

const deliveryLines = (d: OrderEmailData) =>
  d.pickup
    ? `Free pickup in ${esc(d.city)}`
    : `${esc(d.area)}, ${esc(d.city)}${d.landmark ? `<br>Landmark: ${esc(d.landmark)}` : ""}`;

const box = (inner: string) =>
  `<div style="margin:20px 0 0;padding:14px 16px;border-radius:12px;background:#FFF4E6;font-size:14px;line-height:1.55">${inner}</div>`;

export function orderConfirmationMessage(d: OrderEmailData) {
  const first = d.name.split(/\s+/)[0] || "there";
  const arrives = `Arrives in ${d.pickup ? esc(d.city) : "Accra"} in about ${esc(d.estimate.replace("-", "–"))}${d.window ? ` — around <strong>${esc(d.window)}</strong>` : ""}.`;
  return {
    subject: `Order confirmed — ${d.orderNumber}`,
    html: layout(
      `Thank you, ${first} — your order is confirmed`,
      `<p style="font-size:15px;line-height:1.6;margin:0">We've received your payment for order <strong>${esc(d.orderNumber)}</strong>. We'll now buy your items from our suppliers and ship them to Ghana. We'll keep you updated at every step.</p>
${box(`<strong>${arrives}</strong><br>${d.pickup ? "We'll let you know when it's ready to collect." : `Delivering to: ${deliveryLines(d)}`}`)}
${itemsTable(d)}`,
      { label: "Track my order", url: d.trackUrl },
      `Questions? Message us on WhatsApp and quote <strong>${esc(d.orderNumber)}</strong>. Keep this email as your receipt.`,
    ),
    text: [
      `Thank you, ${first} — your order ${d.orderNumber} is confirmed and paid.`,
      "",
      ...d.items.map((i) => `${i.quantity} × ${i.name}${i.variant ? ` (${i.variant})` : ""} — ${formatGHS(i.lineTotal)}`),
      "",
      `Subtotal: ${formatGHS(d.subtotal)}`,
      `Shipping: ${d.shipping === 0 ? "Free" : formatGHS(d.shipping)}`,
      ...(d.discount > 0 ? [`Discount: −${formatGHS(d.discount)}`] : []),
      `Total paid: ${formatGHS(d.total)}`,
      "",
      `Arrives in ${d.pickup ? d.city : "Accra"} in about ${d.estimate}${d.window ? ` (around ${d.window})` : ""}.`,
      `Track your order: ${d.trackUrl}`,
    ].join("\n"),
  };
}

export function newOrderAlertMessage(d: OrderEmailData) {
  const paidBy = d.method === "MOMO" ? "Mobile Money" : d.method === "CARD" ? "card" : "Paystack";
  const count = d.items.reduce((n, i) => n + i.quantity, 0);
  return {
    subject: `New paid order ${d.orderNumber} — ${formatGHS(d.total)} (${count} ${count === 1 ? "item" : "items"})`,
    html: layout(
      `New paid order: ${d.orderNumber}`,
      `<p style="font-size:15px;line-height:1.6;margin:0"><strong>${formatGHS(d.total)}</strong> paid by ${paidBy}. Time to start sourcing.</p>
${box(`<strong>${esc(d.name)}</strong><br>${d.phone ? `${esc(d.phone)}<br>` : ""}${d.email ? `${esc(d.email)}<br>` : ""}${deliveryLines(d)}`)}
${itemsTable(d)}`,
      { label: "Open the order", url: d.adminUrl },
      `Promised to the customer: arrives in about ${esc(d.estimate.replace("-", "–"))}${d.window ? ` (around ${esc(d.window)})` : ""}.`,
    ),
    text: [
      `New paid order ${d.orderNumber}: ${formatGHS(d.total)} by ${paidBy}.`,
      "",
      ...d.items.map((i) => `${i.quantity} × ${i.name}${i.variant ? ` (${i.variant})` : ""} — ${formatGHS(i.lineTotal)}`),
      "",
      `Customer: ${d.name}${d.phone ? `, ${d.phone}` : ""}${d.email ? `, ${d.email}` : ""}`,
      `Delivery: ${d.pickup ? `Free pickup in ${d.city}` : `${d.area}, ${d.city}${d.landmark ? ` (landmark: ${d.landmark})` : ""}`}`,
      `Open it: ${d.adminUrl}`,
    ].join("\n"),
  };
}
