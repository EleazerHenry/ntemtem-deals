# CLAUDE.md — Ntemtem Deals

Project context for Claude Code. Read this first, every session.

## What this is

**Ntemtem Deals** is a Ghana e-commerce platform. Customers browse a
curated catalogue of products (phone accessories, car accessories, home
gadgets, fashion, electronics, home essentials), place and pay for orders
online, and the business sources each item from China per order and
delivers it in Ghana.

It is a real client project. The client is the **same owner as Osika
Express** (the China-to-Ghana freight forwarding platform). He paid a
GHS 5,000 deposit of a GHS 15,000 total build.

## Business model — IMPORTANT

- **Pre-order / order-on-demand.** There is NO stock. The client sources
  each product from China after the customer orders and pays.
- Delivery time: **10-12 days after purchase** — shown clearly on every
  product so customers know what to expect.
- The schema supports an `IN_STOCK` stock type for the future (hybrid
  model) but EVERYTHING launches as `PREORDER`.

## Who's who

- Developer: Eleazer Henry (Kobby), Pegasus Dev Corp, Cape Coast, Ghana
- Client: owner of Ntemtem Deals (same person as Osika Express client)

## Tech stack (same as Osika Express — proven)

- Next.js 16 (App Router, no Cache Components) + TypeScript
- Tailwind CSS + shadcn/ui components
- Prisma v6 ORM (NOT v7) + PostgreSQL on Supabase
- NextAuth (credentials provider, JWT) — email + password, no OAuth for v1
- Paystack for payments (card + MoMo all networks)
- Cloudinary for product photos (q_auto, f_auto, c_limit w_1200)
- Deployed on Vercel
- Package manager: npm only (never pnpm/yarn)

## Brand

- Logo: Ntemtem Deals — a fast shopping cart with a shopping bag,
  Ghana flag accents. Tagline "Fast Deals • Quality Products • To Ghana"
- Brand colours: **orange #F7941D / #F57C00 (primary), black #1A1A1A,
  Ghana accents (red #CE1126, gold #FCD116, green #006B3F)**
- Feel: premium, modern, Shopify-level polish. NOT a cheap template.
- Logo files go in public/ — use a transparent PNG for navbar/footer.

## The schema (13 models)

See prisma/schema.prisma. Models: User, Category, Product,
ProductVariant, Address, DeliveryZone, Cart, CartItem, Order,
OrderItem, OrderStatusHistory, Payment, Coupon.

Key design decisions:
- Products have OPTIONAL variants (hasVariants flag). Simple products
  sell directly; products with options (colours, sizes) use variants.
- OrderItem stores SNAPSHOTS (productName, variantName, price) so order
  history never changes when a product is later edited. Critical.
- Guest checkout allowed: Order can belong to a userId OR carry
  guestName/guestEmail/guestPhone with no account.
- Every order status change writes an OrderStatusHistory row for the
  customer-facing tracking timeline.

## Order lifecycle

PENDING (ordered, awaiting payment) -> CONFIRMED (paid) ->
SOURCING (being bought in China) -> SHIPPED (en route) ->
ARRIVED (in Ghana) -> DELIVERED. Plus CANCELLED.

## Delivery

Four cities with admin-editable fees: Accra, Kumasi, Cape Coast,
Takoradi. Free pickup possible per city (isPickup flag). Fees come
from the DeliveryZone table (awaiting client's actual figures).

## Payments

Paystack handles card + all MoMo networks through one integration.
Flow: /api/payments/initialize -> Paystack checkout -> callback ->
verify against Paystack API -> mark order CONFIRMED + payment SUCCESS.
Test card: 4084 0840 8408 4081. Graceful fallback when keys missing.

Setup when the client's keys arrive (lib/paystack.ts, app/api/payments/*):
- PAYSTACK_SECRET_KEY (sk_test_/sk_live_ + 40 chars) and
  NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY in .env, .env.local AND Vercel, then redeploy.
  Anything shorter (a placeholder) counts as "not configured".
- Paystack dashboard -> Settings -> API Keys & Webhooks -> Webhook URL:
  https://<live domain>/api/payments/webhook  (settles payments even if the
  customer closes the tab; signed HMAC-SHA512, re-verified with Paystack).
- Every payment is re-verified server-side (amount in pesewas + GHS) and
  settling is idempotent (callback and webhook can both arrive).
- Never send the LIVE secret key over chat/email — paste it into Vercel.
- When a payment is confirmed (only the call that flips it to SUCCESS, so once per
  order), lib/order-emails.ts emails the customer a confirmation and the shop a
  "new paid order" alert, after the response. Shop inbox: ORDER_NOTIFY_EMAIL in
  Vercel (unset = no alert). A failed email never affects the payment.

## The two sides of the product

1. STOREFRONT (customers) — premium, Shopify-level:
   - Landing page: hero, featured products, category tiles, promos
   - Catalogue: grid, search, filter by category/price, sort
   - Product detail: photos, description, price, delivery estimate,
     variant selector, add to cart
   - Cart (slide-in drawer) + checkout (address -> payment -> confirm)
   - Guest checkout with optional account creation at the end
   - Customer account: order history, order tracking timeline, profile
   - WhatsApp floating button + "Chat to order" links (Ghana commerce)
   - About, Contact, FAQ, policies (delivery, returns, terms)

2. ADMIN (client runs it himself — like Shopify admin):
   - Products: add/edit/delete, upload photos (drag & drop, Cloudinary),
     set price + compare-at price, assign/create categories, add
     variants, mark featured/active. MUST be simple for a non-technical
     owner — plain language, previews, hints, mobile-friendly.
   - Orders: view all, update status (writes OrderStatusHistory),
     see customer + delivery details, mark paid/delivered
   - Delivery zones: edit fees per city
   - Coupons: create discount codes
   - Settings: business info, policies, about text
   - Dashboard: sales, orders, revenue, top products

## v1 scope (what GHS 15,000 covers)

IN: full storefront, self-service admin, Paystack payments, guest
checkout, discount codes, order tracking timeline, WhatsApp button,
4-city delivery, Cloudinary product photos.

OUT (post-beta / v1.1): product reviews & ratings, wishlist, real
stock-quantity tracking, loyalty points, abandoned-cart emails,
SMS notifications, Google OAuth.

## Conventions

- npm only. Prisma stays v6.
- All API routes: try/catch, Zod validation, proper HTTP codes,
  getServerSession for protected routes, ADMIN role check on /api/admin/*.
- Graceful fallback for all third-party services (Paystack, Cloudinary)
  so missing keys never crash the app.
- Keep .env and .env.local in sync, both gitignored. Never commit secrets.
- After a schema change: npx prisma db push then npx prisma generate.
- Confirm Vercel build is GREEN before reporting a task done — a failed
  build means the live site hasn't changed.
- Each client owns their own infrastructure (Supabase, Vercel, Cloudinary,
  Paystack, domain). Ntemtem gets fresh accounts — separate from Osika.

## Build order (phases)

0. Foundation: schema -> DB, design system, repo, CLAUDE.md  ✓ done
1. Admin product management (so client can add products in parallel)  ✓ done
2. Storefront catalogue (homepage, category, product detail)  <- next
3. Cart + checkout
4. Paystack payments
5. Customer accounts + order tracking
6. Polish (premium design pass, mobile, WhatsApp, deploy)

## Working style

- Work one feature at a time, commit each separately.
- Run npm run dev and verify after each. Confirm Vercel green after push.
- If a component has 3+ interactive features, split the build into parts
  (avoids request timeouts — learned on Osika shipments client).
- If anything is ambiguous, ask before large changes.

## Outstanding from client (chasing)

- Delivery fees per city (Accra/Kumasi/Cape Coast/Takoradi)
- Free pickup location(s)?
- Paystack account opened + test keys
- WhatsApp number, email, socials for the site
- Confirmed: refunds yes (T&C apply); domain ntemtemdeals.com;
  delivery 10-12 days; he uploads products & photos himself.

## Client handover checklist

At final handover the client must own every account the store runs on.
Transfer (or recreate under the client's email) and confirm each one:

- [ ] **Supabase** — transfer the Ntemtem project to the client's
      organisation (Project settings -> Transfer project). Rotate the DB
      password afterwards and update DATABASE_URL / DIRECT_URL in Vercel.
- [ ] **Vercel** — transfer the ntemtem-deals project to the client's
      team/account; re-check all environment variables after the move.
- [ ] **GitHub repo** — transfer EleazerHenry/ntemtem-deals to the
      client's GitHub account (or add him as owner); reconnect Vercel to it.
- [ ] **Cloudinary** — currently on a SHARED account (cloud `dpg7hsmvt`,
      which also holds `edhotel` assets). Create a fresh account under the
      client's email, re-upload/migrate everything in `ntemtem-deals/`,
      rewrite the stored image URLs (Product.images, Category.image) to
      the new cloud name, then swap the CLOUDINARY_* keys in Vercel.
- [ ] **Domain ntemtemdeals.com** — registered/transferred in the client's
      name; DNS pointed at Vercel; HTTPS working on www + apex.
- [ ] **Admin password** — change from the seed default (`Admin@1234`)
      before go-live, and change the admin email to the client's own.
- [ ] **Paystack** — live keys from the client's own account (not test keys).
- [ ] Rotate NEXTAUTH_SECRET and any keys the developer has seen.
      NOTE: admin 2FA secrets are encrypted with a key derived from
      TWO_FACTOR_KEY (or NEXTAUTH_SECRET if unset). Rotating that secret
      makes existing authenticator setups unreadable: set TWO_FACTOR_KEY to
      the OLD NEXTAUTH_SECRET value first, or have the admin sign in with a
      backup code and set 2FA up again.

## Admin two-step sign-in (2FA)

- Settings → Two-step sign-in: QR + manual key, confirmed by a code before it
  turns on; 10 one-time backup codes shown once (stored bcrypt-hashed).
- Sign-in: password, then a 6-digit code or a backup code. 5 code tries per
  15 min per account. A used code/backup code can't be reused.
- Lockout (lost phone AND backup codes): verify it's really the owner, then
  `npx tsx scripts/admin-2fa-off.ts <email>`.
