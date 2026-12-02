"use server";

import bcrypt from "bcryptjs";
import { getServerSession } from "next-auth";
import { headers } from "next/headers";
import { Prisma } from "@prisma/client";
import { sendVerificationEmail } from "@/lib/account";
import { authOptions } from "@/lib/auth";
import { loadCartView, resolveCart } from "@/lib/cart";
import { checkCoupon, getDeliveryZones, isValidOrderKey, servesCity, nextOrderNumber, orderKey, orderPath, orderTotal } from "@/lib/checkout";
import { paystackSecret, startOrderPayment } from "@/lib/paystack";
import { prisma } from "@/lib/prisma";
import { LIMITS, clientIp, hit, waitLabel } from "@/lib/rate-limit";
import {
  accountPasswordSchema,
  checkoutFieldErrors,
  checkoutSchema,
  type CheckoutFieldErrors,
  type CheckoutInput,
} from "@/lib/validations/checkout";

export type CouponResult = { ok: true; code: string; discount: number; label: string } | { ok: false; error: string };

/** "Apply" button: checks the code against the visitor's real cart subtotal. */
export async function applyCoupon(code: string): Promise<CouponResult> {
  // Guessing codes one after another
  const limit = await hit(`coupon:ip:${await clientIp()}`, LIMITS.couponPerIp);
  if (!limit.ok) return { ok: false, error: `Too many codes tried. Try again in ${waitLabel(limit.retryAfterSeconds)}.` };
  try {
    const cart = await resolveCart({ create: false });
    const view = cart ? await loadCartView(cart.id) : null;
    if (!view?.count) return { ok: false, error: "Your cart is empty." };
    const result = await checkCoupon(String(code).slice(0, 30), view.subtotal);
    return result.ok ? { ok: true, code: result.code, discount: result.discount, label: result.label } : result;
  } catch (error) {
    console.error("applyCoupon failed", error);
    return { ok: false, error: "Couldn't check that code. Please try again." };
  }
}

export type PlaceOrderResult =
  | { ok: true; redirectTo: string; orderNumber: string; orderKey: string; payUrl: string | null }
  | {
      ok: false;
      fieldErrors?: CheckoutFieldErrors;
      formError?: string;
      /** Prices, fees or the coupon changed since the page loaded */
      updatedTotal?: number;
      cartChanged?: boolean;
    };

class CouponUsedUp extends Error {}

/** Same checks as /api/payments/initialize (the order was just made, so it's theirs and unpaid). */
async function startPaymentNow(order: { id: string; orderNumber: string; total: number; email: string }): Promise<string | null> {
  try {
    const limit = await hit(`pay:ip:${await clientIp()}`, LIMITS.payPerIp);
    if (!limit.ok) return null;
    const h = await headers();
    const host = h.get("host");
    if (!host) return null;
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    return await startOrderPayment(order, `${proto}://${host}`);
  } catch (error) {
    console.error("placeOrder: couldn't start the payment", error);
    return null;
  }
}

export async function placeOrder(input: CheckoutInput): Promise<PlaceOrderResult> {
  const parsed = checkoutSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: checkoutFieldErrors(parsed.error) };
  const data = parsed.data;
  try {
    // Everything below is recomputed here — nothing about money comes from the browser.
    // These reads don't depend on each other, so they run side by side.
    const [limit, user, cartAndView, zones] = await Promise.all([
      clientIp().then((ip) => hit(`order:ip:${ip}`, LIMITS.orderPerIp)),
      getServerSession(authOptions).then((session) =>
        session?.user?.id ? prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true } }) : null,
      ),
      resolveCart({ create: false }).then(async (cart) => (cart ? { cart, view: await loadCartView(cart.id) } : null)),
      getDeliveryZones(),
    ]);
    if (!limit.ok) return { ok: false, formError: `Too many orders in a short time. Try again in ${waitLabel(limit.retryAfterSeconds)}, or message us on WhatsApp.` };

    const cart = cartAndView?.cart;
    const view = cartAndView?.view;
    if (!cart || !view || view.count === 0) return { ok: false, formError: "Your cart is empty.", cartChanged: true };
    if (view.lines.some((l) => l.unavailable)) {
      return { ok: false, formError: "Some items are no longer available. Remove them from your cart, then try again.", cartChanged: true };
    }

    if (!servesCity(zones, data.city, data.method)) {
      return { ok: false, fieldErrors: { city: data.method === "pickup" ? "Free pickup isn't available in that city." : "We don't deliver to that city yet." } };
    }

    let coupon: { id: string; discount: number; maxUses: number | null } | null = null;
    if (data.couponCode) {
      const check = await checkCoupon(data.couponCode, view.subtotal);
      if (!check.ok) return { ok: false, fieldErrors: { couponCode: check.error } };
      coupon = { id: check.id, discount: check.discount, maxUses: check.maxUses };
    }

    // Shipping is per product (fee × quantity), recomputed from the database — never from the browser
    const shipping = view.shipping;
    const total = orderTotal(view.subtotal, shipping, coupon?.discount ?? 0);
    if (Math.abs(total - data.expectedTotal) > 0.009) {
      return {
        ok: false,
        updatedTotal: total,
        cartChanged: true,
        formError: "Your total changed (a price or fee was updated). Please check it and place your order again.",
      };
    }

    const lines = view.lines;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const order = await prisma.$transaction(
          async (tx) => {
            if (coupon) {
              // Count the use only if there's still one left (two shoppers can't take the last one)
              const used = await tx.coupon.updateMany({
                where: { id: coupon.id, isActive: true, ...(coupon.maxUses !== null && { usedCount: { lt: coupon.maxUses } }) },
                data: { usedCount: { increment: 1 } },
              });
              if (used.count === 0) throw new CouponUsedUp();
            }

            const addressData = {
              fullName: data.fullName,
              phone: data.phone,
              city: data.city,
              area: data.method === "pickup" ? "Free pickup" : data.area,
              landmark: data.landmark || null,
            };
            // Signed-in customers: reuse an identical saved address instead of piling up copies
            const existingAddress = user
              ? await tx.address.findFirst({ where: { userId: user.id, ...addressData }, select: { id: true } })
              : null;
            const hasDefault = user ? (await tx.address.count({ where: { userId: user.id, isDefault: true } })) > 0 : true;
            const address =
              existingAddress ??
              (await tx.address.create({
                data: { ...addressData, userId: user?.id ?? null, isDefault: !hasDefault && data.method === "delivery" },
                select: { id: true },
              }));

            const created = await tx.order.create({
              data: {
                orderNumber: await nextOrderNumber(tx),
                userId: user?.id ?? null,
                // Contact details always kept on the order (guests and customers alike)
                guestName: data.fullName,
                guestEmail: data.email,
                guestPhone: data.phone,
                addressId: address.id,
                deliveryCity: data.city,
                deliveryArea: data.method === "pickup" ? "Free pickup" : data.area,
                deliveryLandmark: data.landmark || null,
                subtotal: view.subtotal,
                deliveryFee: shipping, // the order's shipping total
                discountAmount: coupon?.discount ?? 0,
                couponId: coupon?.id ?? null,
                total,
                status: "PENDING",
                paymentStatus: "UNPAID",
                items: {
                  create: lines.map((l) => ({
                    productId: l.productId,
                    variantId: l.variantId,
                    // Snapshots: the order never changes if the product is edited later
                    productName: l.name,
                    variantName: l.variantName,
                    price: l.unitPrice,
                    quantity: l.quantity,
                  })),
                },
                statusHistory: { create: { status: "PENDING", note: "Order placed — waiting for payment." } },
              },
              select: { id: true, orderNumber: true },
            });

            await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
            return created;
          },
          { timeout: 20_000, maxWait: 10_000 },
        );
        // Straight on to Paystack in the same request — no second trip from the phone.
        // If it can't start, the browser falls back to the order page's pay button as before.
        const payUrl = paystackSecret() ? await startPaymentNow({ ...order, total, email: data.email }) : null;
        return { ok: true, redirectTo: orderPath(order), orderNumber: order.orderNumber, orderKey: orderKey(order.id), payUrl };
      } catch (error) {
        if (error instanceof CouponUsedUp) {
          return { ok: false, fieldErrors: { couponCode: "That code was just used up. Remove it to continue." } };
        }
        // Two orders took the same number at the same moment — try the next one
        const clash = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
        if (!clash || attempt === 2) throw error;
      }
    }
    throw new Error("unreachable");
  } catch (error) {
    console.error("placeOrder failed", error);
    return { ok: false, formError: "We couldn't place your order. Nothing was charged — please try again." };
  }
}

export type CreateAccountResult = { ok: true; email: string } | { ok: false; error: string };

/** "Save your details" on the order page: turns a guest order into an account. */
export async function createAccountForOrder(orderId: string, key: string, password: string): Promise<CreateAccountResult> {
  const pw = accountPasswordSchema.safeParse(password);
  if (!pw.success) return { ok: false, error: pw.error.issues[0].message };
  if (typeof orderId !== "string" || !isValidOrderKey(orderId, key)) return { ok: false, error: "This link isn't valid any more." };
  const limit = await hit(`save-account:ip:${await clientIp()}`, LIMITS.saveAccountPerIp);
  if (!limit.ok) return { ok: false, error: `Too many attempts. Try again in ${waitLabel(limit.retryAfterSeconds)}.` };

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true, guestName: true, guestEmail: true, guestPhone: true, addressId: true },
    });
    if (!order?.guestEmail) return { ok: false, error: "This order can't be linked to an account." };
    if (order.userId) return { ok: false, error: "This order is already saved to an account." };
    const existing = await prisma.user.findUnique({ where: { email: order.guestEmail }, select: { id: true } });
    if (existing) {
      return { ok: false, error: `There's already an account for ${order.guestEmail}. Sign in to it to see your orders.` };
    }

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: order.guestName ?? "Customer",
          email: order.guestEmail!,
          phone: order.guestPhone,
          passwordHash: await bcrypt.hash(pw.data, 12),
          role: "CUSTOMER",
        },
        select: { id: true },
      });
      // Only THIS order: the email isn't verified, so other guest orders with the same
      // address must not be handed to whoever typed it
      await tx.order.update({ where: { id: orderId }, data: { userId: user.id } });
      if (order.addressId) await tx.address.update({ where: { id: order.addressId }, data: { userId: user.id } });
      return user;
    });
    await sendVerificationEmail({ id: created.id, name: order.guestName ?? "there", email: order.guestEmail });
    return { ok: true, email: order.guestEmail };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "An account with this email was just created. Sign in to it instead." };
    }
    console.error("createAccountForOrder failed", error);
    return { ok: false, error: "Couldn't create your account. Please try again." };
  }
}
