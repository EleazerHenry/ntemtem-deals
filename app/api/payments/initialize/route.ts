import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { isValidOrderKey } from "@/lib/checkout";
import { paystackSecret, startOrderPayment } from "@/lib/paystack";
import { prisma } from "@/lib/prisma";
import { LIMITS, hit, ipFrom } from "@/lib/rate-limit";

const schema = z.object({ orderNumber: z.string().regex(/^NTD-\d+$/), key: z.string().max(64).optional() });

/** "Proceed to payment": creates a Paystack transaction and returns where to send the customer. */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  if (!paystackSecret()) {
    return NextResponse.json(
      { error: "Online payment isn't switched on yet. Your order is saved — we'll contact you about paying.", notConfigured: true },
      { status: 503 },
    );
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Something went wrong — please refresh the page." }, { status: 400 });

  try {
    // Independent lookups, side by side
    const [limit, order, session] = await Promise.all([
      hit(`pay:ip:${ipFrom((name) => request.headers.get(name))}`, LIMITS.payPerIp),
      prisma.order.findUnique({
        where: { orderNumber: parsed.data.orderNumber },
        select: { id: true, orderNumber: true, userId: true, guestEmail: true, total: true, status: true, paymentStatus: true },
      }),
      getServerSession(authOptions),
    ]);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many payment attempts. Wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const allowed = order && ((order.userId && order.userId === session?.user?.id) || isValidOrderKey(order.id, parsed.data.key));
    if (!order || !allowed) return NextResponse.json({ error: "We couldn't find that order." }, { status: 404 });
    if (order.paymentStatus === "PAID") return NextResponse.json({ error: "This order is already paid. Thank you!" }, { status: 409 });
    if (order.status === "CANCELLED") return NextResponse.json({ error: "This order was cancelled." }, { status: 409 });
    if (!order.guestEmail) return NextResponse.json({ error: "This order has no email for the receipt — please contact us." }, { status: 409 });

    const authorizationUrl = await startOrderPayment({ ...order, email: order.guestEmail }, new URL(request.url).origin);
    return NextResponse.json({ authorizationUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("payments/initialize failed", error);
    return NextResponse.json({ error: "We couldn't start the payment. Please try again in a moment." }, { status: 502 });
  }
}
