import type { Metadata } from "next";
import { getServerSession } from "next-auth";
import { preconnect } from "react-dom";
import { CheckoutForm } from "@/components/store/checkout/checkout-form";
import { authOptions } from "@/lib/auth";
import { getDeliveryZones } from "@/lib/checkout";
import { paystackSecret } from "@/lib/paystack";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };

export default async function CheckoutPage() {
  const [zones, session] = await Promise.all([getDeliveryZones(), getServerSession(authOptions)]);
  const userId = session?.user?.id;
  // Both lookups at once; signed-in shoppers start from their default (or latest) delivery address
  const [user, address] = userId
    ? await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, phone: true } }),
        prisma.address.findFirst({
          where: { userId, NOT: { area: "Free pickup" } },
          orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
          select: { fullName: true, phone: true, city: true, area: true, landmark: true },
        }),
      ])
    : [null, null];
  // Paystack's checkout opens right after "Place order": connect to it while they fill the form
  if (paystackSecret()) preconnect("https://checkout.paystack.com");

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 pb-16 sm:px-8 sm:pt-10">
      <h1 className="mb-8 text-3xl font-bold sm:text-4xl">Checkout</h1>
      <CheckoutForm
        zones={zones}
        signedIn={!!user}
        paymentsEnabled={!!paystackSecret()}
        prefill={{
          fullName: address?.fullName ?? user?.name ?? "",
          email: user?.email ?? "",
          phone: address?.phone ?? user?.phone ?? "",
          city: address && zones.some((z) => z.city === address.city) ? address.city : "",
          area: address?.area ?? "",
          landmark: address?.landmark ?? "",
        }}
      />
    </div>
  );
}
