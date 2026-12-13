// Database schema (MySQL 5.7+/8.x and MariaDB 10.4+). Money is stored in
// integer cents. Generate migrations with `npm run db:generate`.

import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  customType,
  date,
  datetime,
  index,
  int,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  timestamp,
  tinyint,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/** JSON stored portably: MySQL returns parsed JSON, MariaDB returns text — both are handled. */
const jsonCol = <T>(name: string) =>
  customType<{ data: T; driverData: string }>({
    dataType: () => "json",
    toDriver: (value) => JSON.stringify(value),
    fromDriver: (value) => (typeof value === "string" ? (JSON.parse(value) as T) : (value as T)),
  })(name);

const id = () => int("id").primaryKey().autoincrement();
const createdAt = () => timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`);
const updatedAt = () => timestamp("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`).onUpdateNow();

/* ───────────── Staff & auth ───────────── */

export const adminUsers = mysqlTable(
  "admin_users",
  {
    id: id(),
    email: varchar("email", { length: 191 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    role: mysqlEnum("role", ["owner", "admin", "staff"]).notNull().default("staff"),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: datetime("last_login_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("admin_users_email_uq").on(t.email)],
);

export const adminSessions = mysqlTable(
  "admin_sessions",
  {
    // SHA-256 of the session token; the raw token only ever lives in the cookie.
    id: char("id", { length: 64 }).primaryKey(),
    userId: int("user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    expiresAt: datetime("expires_at").notNull(),
    ip: varchar("ip", { length: 64 }),
    userAgent: varchar("user_agent", { length: 255 }),
    createdAt: createdAt(),
  },
  (t) => [index("admin_sessions_user_idx").on(t.userId)],
);

export const loginAttempts = mysqlTable(
  "login_attempts",
  {
    id: id(),
    email: varchar("email", { length: 191 }),
    ip: varchar("ip", { length: 64 }),
    success: boolean("success").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("login_attempts_ip_idx").on(t.ip, t.createdAt), index("login_attempts_email_idx").on(t.email, t.createdAt)],
);

/* ───────────── Catalogue ───────────── */

export const categories = mysqlTable(
  "categories",
  {
    id: id(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    blurb: varchar("blurb", { length: 255 }).notNull().default(""),
    sortOrder: int("sort_order").notNull().default(0),
    /** Markdown shown on the category page (/shop/<slug>), loaded on its own so it never reaches the shop menu. */
    intro: text("intro"),
    seoTitle: varchar("seo_title", { length: 160 }),
    seoDescription: varchar("seo_description", { length: 320 }),
    /** Last change to what visitors read (name, blurb, intro, SEO fields): sitemap lastmod and JSON-LD dateModified. */
    contentUpdatedAt: datetime("content_updated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("categories_slug_uq").on(t.slug)],
);

export type Spec = { label: string; value: string };

export const products = mysqlTable(
  "products",
  {
    id: id(),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    tagline: varchar("tagline", { length: 255 }).notNull().default(""),
    categoryId: int("category_id").references(() => categories.id, { onDelete: "set null" }),
    status: mysqlEnum("status", ["active", "draft", "archived"]).notNull().default("draft"),
    priceCents: int("price_cents").notNull(),
    compareAtCents: int("compare_at_cents"),
    badge: varchar("badge", { length: 40 }),
    featured: boolean("featured").notNull().default(false),
    sortOrder: int("sort_order").notNull().default(0),
    trackInventory: boolean("track_inventory").notNull().default(true),
    stockQty: int("stock_qty").notNull().default(0),
    lowStockThreshold: int("low_stock_threshold").notNull().default(5),
    allowBackorder: boolean("allow_backorder").notNull().default(false),
    /** Packed weight in grams, for shipping by weight. Null: not set yet (counts as 0). A bundle's weight is its items'. */
    weightGrams: int("weight_grams"),
    summary: text("summary"),
    highlights: jsonCol<string[]>("highlights"),
    specs: jsonCol<Spec[]>("specs"),
    inTheBox: jsonCol<string[]>("in_the_box"),
    optionName: varchar("option_name", { length: 60 }),
    optionValues: jsonCol<string[]>("option_values"),
    artKey: varchar("art_key", { length: 40 }),
    seoTitle: varchar("seo_title", { length: 160 }),
    seoDescription: varchar("seo_description", { length: 320 }),
    /** The maker's brand, part number and barcode, for structured data and product feeds. */
    brand: varchar("brand", { length: 80 }),
    mpn: varchar("mpn", { length: 80 }),
    gtin: varchar("gtin", { length: 14 }),
    /** Long Markdown description for the product page. Loaded per page (getProductDetail), never with the catalogue. */
    description: mediumtext("description"),
    /**
     * Last change to what visitors read (copy, specs, SEO fields, images). Unlike updated_at it doesn't move when
     * stock changes, so it can be the sitemap lastmod and JSON-LD dateModified.
     */
    contentUpdatedAt: datetime("content_updated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_slug_uq").on(t.slug),
    index("products_status_idx").on(t.status),
    index("products_category_idx").on(t.categoryId),
  ],
);

/**
 * What a bundle contains. A product with rows here is a bundle: it has no stock of its own, it sells for as long as
 * every item is in stock, and an order of it takes its items out of stock (src/lib/bundles.ts).
 */
export const productBundleItems = mysqlTable(
  "product_bundle_items",
  {
    id: id(),
    bundleId: int("bundle_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    // Restrict: deleting an item must never quietly shrink a bundle that still sells at the bundle's price.
    productId: int("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    quantity: int("quantity").notNull().default(1),
    /** Which of the item's options the bundle ships with, when the item has options. */
    optionValue: varchar("option_value", { length: 80 }),
    sortOrder: int("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("product_bundle_items_uq").on(t.bundleId, t.productId), index("product_bundle_items_product_idx").on(t.productId)],
);

/** A bundle's contents as ordered, kept on the order line: stock goes back to these, whatever the bundle holds later. */
export type OrderedComponent = { productId: number; name: string; option?: string; quantity: number };

/** File bytes as a MEDIUMBLOB (up to 16 MB). */
const mediumBlob = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "mediumblob" });

/**
 * Uploaded files (product images), served by /media/[...key]. They live in the database, not on disk, because
 * the host builds every deploy into a fresh folder: files written next to the app were lost on the next push.
 */
export const media = mysqlTable("media", {
  key: varchar("key", { length: 191 }).primaryKey(),
  contentType: varchar("content_type", { length: 64 }).notNull(),
  data: mediumBlob("data").notNull(),
  createdAt: createdAt(),
});

export const productImages = mysqlTable(
  "product_images",
  {
    id: id(),
    productId: int("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    url: varchar("url", { length: 500 }).notNull(),
    storageKey: varchar("storage_key", { length: 255 }),
    alt: varchar("alt", { length: 255 }).notNull().default(""),
    width: int("width"),
    height: int("height"),
    sortOrder: int("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("product_images_product_idx").on(t.productId, t.sortOrder)],
);

/* ───────────── Customers & orders ───────────── */

export const customers = mysqlTable(
  "customers",
  {
    id: id(),
    email: varchar("email", { length: 191 }).notNull(),
    firstName: varchar("first_name", { length: 80 }).notNull().default(""),
    lastName: varchar("last_name", { length: 80 }).notNull().default(""),
    phone: varchar("phone", { length: 40 }),
    country: varchar("country", { length: 80 }),
    ordersCount: int("orders_count").notNull().default(0),
    totalSpentCents: int("total_spent_cents").notNull().default(0),
    lastOrderAt: datetime("last_order_at"),
    notes: text("notes"),
    // Account: opens when the customer asks for one (at checkout, or by signing in with Discord or Google) or
    // staff open one; null for guests. No password: customers sign in with a code emailed to them (login_codes).
    accountCreatedAt: datetime("account_created_at"),
    lastLoginAt: datetime("last_login_at"),
    // Signed in with Discord or Google. A linked Discord account also lets the bot show the customer their own orders.
    discordId: varchar("discord_id", { length: 32 }),
    discordUsername: varchar("discord_username", { length: 64 }),
    googleId: varchar("google_id", { length: 64 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("customers_email_uq").on(t.email), uniqueIndex("customers_discord_uq").on(t.discordId), uniqueIndex("customers_google_uq").on(t.googleId)],
);

/** The sign-in code last emailed to a customer: one per customer, works once, for 10 minutes. Stored only as a hash. */
export const loginCodes = mysqlTable("login_codes", {
  customerId: int("customer_id")
    .primaryKey()
    .references(() => customers.id, { onDelete: "cascade" }),
  codeHash: char("code_hash", { length: 64 }).notNull(),
  expiresAt: datetime("expires_at").notNull(),
  createdAt: createdAt(),
});

/** "Set your password" links, emailed to staff. Single use, and stored only as a hash. */
export const passwordResets = mysqlTable(
  "password_resets",
  {
    // SHA-256 of the token; the raw token only ever lives in the emailed link.
    id: char("id", { length: 64 }).primaryKey(),
    kind: mysqlEnum("kind", ["customer", "admin"]).notNull(),
    subjectId: int("subject_id").notNull(),
    expiresAt: datetime("expires_at").notNull(),
    usedAt: datetime("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("password_resets_subject_idx").on(t.kind, t.subjectId)],
);

/** An account's saved shipping addresses: kept from orders it places, managed on /account/details, offered at checkout. */
export const customerAddresses = mysqlTable(
  "customer_addresses",
  {
    id: id(),
    customerId: int("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    firstName: varchar("first_name", { length: 80 }).notNull(),
    lastName: varchar("last_name", { length: 80 }).notNull(),
    address1: varchar("address1", { length: 191 }).notNull(),
    address2: varchar("address2", { length: 191 }),
    city: varchar("city", { length: 120 }).notNull(),
    region: varchar("region", { length: 120 }),
    postalCode: varchar("postal_code", { length: 40 }).notNull(),
    country: varchar("country", { length: 80 }).notNull(),
    // The one checkout picks first. Each account with addresses has exactly one.
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("customer_addresses_customer_idx").on(t.customerId)],
);

export const customerSessions = mysqlTable(
  "customer_sessions",
  {
    // SHA-256 of the session token; the raw token only ever lives in the cookie.
    id: char("id", { length: 64 }).primaryKey(),
    customerId: int("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    // "orders": a guest who proved their email with a code on /track. It shows their orders, nothing else.
    scope: mysqlEnum("scope", ["account", "orders"]).notNull().default("account"),
    expiresAt: datetime("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("customer_sessions_customer_idx").on(t.customerId)],
);

export const ORDER_STATUSES = ["pending", "processing", "shipped", "delivered", "cancelled", "refunded"] as const;
export const PAYMENT_STATUSES = ["unpaid", "paid", "refunded", "failed"] as const;

export const orders = mysqlTable(
  "orders",
  {
    id: id(),
    number: varchar("number", { length: 20 }).notNull(),
    customerId: int("customer_id").references(() => customers.id, { onDelete: "set null" }),
    status: mysqlEnum("status", ORDER_STATUSES).notNull().default("pending"),
    paymentStatus: mysqlEnum("payment_status", PAYMENT_STATUSES).notNull().default("unpaid"),
    paymentMethod: varchar("payment_method", { length: 30 }).notNull(),
    paymentRef: varchar("payment_ref", { length: 191 }),
    // Razorpay order this order is paid through (card checkout); payments and webhooks are matched on it.
    razorpayOrderId: varchar("razorpay_order_id", { length: 40 }),
    email: varchar("email", { length: 191 }).notNull(),
    phone: varchar("phone", { length: 40 }),
    firstName: varchar("first_name", { length: 80 }).notNull(),
    lastName: varchar("last_name", { length: 80 }).notNull(),
    address1: varchar("address1", { length: 191 }).notNull(),
    address2: varchar("address2", { length: 191 }),
    city: varchar("city", { length: 120 }).notNull(),
    region: varchar("region", { length: 120 }),
    postalCode: varchar("postal_code", { length: 40 }).notNull(),
    country: varchar("country", { length: 80 }).notNull(),
    subtotalCents: int("subtotal_cents").notNull(),
    shippingCents: int("shipping_cents").notNull().default(0),
    /** The items' packed weight in grams, as shipping was worked out from it. Null on orders placed before weights. */
    weightGrams: int("weight_grams"),
    discountCents: int("discount_cents").notNull().default(0),
    /** Checkout fees charged on this order (Settings > Checkout & payments), included in the total. Null: none. */
    fees: jsonCol<{ name: string; cents: number }[]>("fees"),
    totalCents: int("total_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    discountCode: varchar("discount_code", { length: 40 }),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    trackingCarrier: varchar("tracking_carrier", { length: 60 }),
    trackingNumber: varchar("tracking_number", { length: 120 }),
    paidAt: datetime("paid_at"),
    shippedAt: datetime("shipped_at"),
    deliveredAt: datetime("delivered_at"),
    cancelledAt: datetime("cancelled_at"),
    ip: varchar("ip", { length: 64 }),
    /** The affiliate partner who referred the order, and how: their link (cookie) or their code at checkout. */
    affiliateId: int("affiliate_id").references(() => affiliates.id, { onDelete: "set null" }),
    affiliateSource: mysqlEnum("affiliate_source", ["link", "code"]),
    /** The customer's Discord account, if they connected it at checkout (or it's linked to their account). For the team to reach them. */
    discordId: varchar("discord_id", { length: 32 }),
    discordUsername: varchar("discord_username", { length: 64 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_uq").on(t.number),
    index("orders_status_idx").on(t.status),
    index("orders_created_idx").on(t.createdAt),
    index("orders_email_idx").on(t.email),
    index("orders_customer_idx").on(t.customerId),
    uniqueIndex("orders_razorpay_order_uq").on(t.razorpayOrderId),
    index("orders_affiliate_idx").on(t.affiliateId),
  ],
);

export const orderItems = mysqlTable(
  "order_items",
  {
    id: id(),
    orderId: int("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: int("product_id").references(() => products.id, { onDelete: "set null" }),
    productSlug: varchar("product_slug", { length: 120 }).notNull(),
    productName: varchar("product_name", { length: 160 }).notNull(),
    optionValue: varchar("option_value", { length: 80 }),
    unitPriceCents: int("unit_price_cents").notNull(),
    quantity: int("quantity").notNull(),
    lineTotalCents: int("line_total_cents").notNull(),
    /** For a bundle: what one of it held when ordered (quantities per bundle). Null for an ordinary product. */
    components: jsonCol<OrderedComponent[]>("components"),
  },
  (t) => [index("order_items_order_idx").on(t.orderId), index("order_items_product_idx").on(t.productId)],
);

export const orderEvents = mysqlTable(
  "order_events",
  {
    id: id(),
    orderId: int("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 30 }).notNull(),
    message: varchar("message", { length: 500 }).notNull(),
    adminId: int("admin_id").references(() => adminUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId)],
);

export const discountCodes = mysqlTable(
  "discount_codes",
  {
    id: id(),
    code: varchar("code", { length: 40 }).notNull(),
    kind: mysqlEnum("kind", ["percent", "fixed"]).notNull(),
    // percent: 1–100, fixed: cents
    value: int("value").notNull(),
    minSubtotalCents: int("min_subtotal_cents").notNull().default(0),
    maxUses: int("max_uses"),
    usedCount: int("used_count").notNull().default(0),
    startsAt: datetime("starts_at"),
    endsAt: datetime("ends_at"),
    isActive: boolean("is_active").notNull().default(true),
    /** Set on single-use codes a customer got for loyalty points; they're listed under Loyalty, not Discounts. */
    customerId: int("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    /** Only these products are discounted; null means the whole order. */
    productIds: jsonCol<number[]>("product_ids"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("discount_codes_code_uq").on(t.code)],
);

/* ───────────── Community & inbox ───────────── */

export const reviews = mysqlTable(
  "reviews",
  {
    id: id(),
    productId: int("product_id").references(() => products.id, { onDelete: "set null" }),
    name: varchar("name", { length: 80 }).notNull(),
    handle: varchar("handle", { length: 80 }),
    email: varchar("email", { length: 191 }),
    rating: tinyint("rating").notNull(),
    body: text("body").notNull(),
    status: mysqlEnum("status", ["pending", "approved", "rejected"]).notNull().default("pending"),
    source: varchar("source", { length: 40 }).notNull().default("site"),
    /** The account that wrote it (verified buyer), if any. */
    customerId: int("customer_id").references(() => customers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("reviews_status_idx").on(t.status), index("reviews_product_idx").on(t.productId)],
);

export const messages = mysqlTable(
  "messages",
  {
    id: id(),
    name: varchar("name", { length: 120 }).notNull(),
    email: varchar("email", { length: 191 }).notNull(),
    orderNumber: varchar("order_number", { length: 40 }),
    topic: varchar("topic", { length: 60 }).notNull(),
    body: text("body").notNull(),
    status: mysqlEnum("status", ["open", "closed"]).notNull().default("open"),
    ip: varchar("ip", { length: 64 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("messages_status_idx").on(t.status, t.createdAt)],
);

export const subscribers = mysqlTable(
  "subscribers",
  {
    id: id(),
    email: varchar("email", { length: 191 }).notNull(),
    source: varchar("source", { length: 40 }).notNull().default("footer"),
    unsubscribedAt: datetime("unsubscribed_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("subscribers_email_uq").on(t.email)],
);

/* ───────────── Finance ───────────── */

/** Money the business spends, recorded in /admin/expenses. Dated by the day it was paid (no time zone). */
export const expenses = mysqlTable(
  "expenses",
  {
    id: id(),
    spentOn: date("spent_on", { mode: "string" }).notNull(),
    amountCents: int("amount_cents").notNull(),
    category: varchar("category", { length: 60 }).notNull(),
    vendor: varchar("vendor", { length: 120 }).notNull().default(""),
    description: varchar("description", { length: 500 }).notNull().default(""),
    paymentMethod: varchar("payment_method", { length: 40 }).notNull().default(""),
    reference: varchar("reference", { length: 120 }).notNull().default(""),
    createdBy: int("created_by").references(() => adminUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("expenses_spent_on_idx").on(t.spentOn), index("expenses_category_idx").on(t.category)],
);

export const COST_KINDS = ["per-item", "per-order", "percent"] as const;

/**
 * What a sale costs the business (supplier price, postage, payment fees), defined in /admin/expenses/costs and set
 * per product. Values are cents, or hundredths of a percent for "percent" (185 = 1.85%).
 */
export const costFields = mysqlTable("cost_fields", {
  id: id(),
  name: varchar("name", { length: 60 }).notNull(),
  kind: mysqlEnum("kind", COST_KINDS).notNull(),
  /** For products that don't set their own value; null: none. */
  defaultValue: int("default_value"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A product's own value for a cost field. */
export const productCosts = mysqlTable(
  "product_costs",
  {
    productId: int("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    costFieldId: int("cost_field_id")
      .notNull()
      .references(() => costFields.id, { onDelete: "cascade" }),
    value: int("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.costFieldId] })],
);

/**
 * What an order cost when it was placed, by cost field, so later changes to costs don't rewrite past profit. Kept
 * apart from orders so costs never travel with an order row. Orders without one use the products' current costs.
 */
export const orderCosts = mysqlTable("order_costs", {
  orderId: int("order_id")
    .primaryKey()
    .references(() => orders.id, { onDelete: "cascade" }),
  costs: jsonCol<{ name: string; cents: number }[]>("costs").notNull(),
  createdAt: createdAt(),
});

/* ───────────── Loyalty ───────────── */

/** Rewards customers can buy with points, set up in /admin/loyalty. Each redemption issues a single-use discount code. */
export const loyaltyOffers = mysqlTable("loyalty_offers", {
  id: id(),
  title: varchar("title", { length: 80 }).notNull(),
  description: varchar("description", { length: 255 }).notNull().default(""),
  pointsCost: int("points_cost").notNull(),
  kind: mysqlEnum("kind", ["percent", "fixed"]).notNull(),
  // percent: 1–100, fixed: cents
  value: int("value").notNull(),
  minSubtotalCents: int("min_subtotal_cents").notNull().default(0),
  /** Only these products are discounted by the codes it issues; null means the whole order. */
  productIds: jsonCol<number[]>("product_ids"),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: int("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Every change to a customer's points. The balance is the sum; nothing is ever edited in place. */
export const loyaltyLedger = mysqlTable(
  "loyalty_ledger",
  {
    id: id(),
    customerId: int("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    points: int("points").notNull(),
    // order: earned or taken back with a paid order · redeem: spent on an offer · adjust: changed by staff
    kind: mysqlEnum("kind", ["order", "redeem", "adjust"]).notNull(),
    orderId: int("order_id").references(() => orders.id, { onDelete: "set null" }),
    discountCodeId: int("discount_code_id").references(() => discountCodes.id, { onDelete: "set null" }),
    adminId: int("admin_id").references(() => adminUsers.id, { onDelete: "set null" }),
    note: varchar("note", { length: 255 }).notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("loyalty_ledger_customer_idx").on(t.customerId), index("loyalty_ledger_order_idx").on(t.orderId)],
);

/* ───────────── Settings & audit ───────────── */

export const settings = mysqlTable("settings", {
  key: varchar("key", { length: 80 }).primaryKey(),
  value: jsonCol<unknown>("value").notNull(),
  updatedAt: updatedAt(),
});

export const activityLog = mysqlTable(
  "activity_log",
  {
    id: id(),
    adminId: int("admin_id").references(() => adminUsers.id, { onDelete: "set null" }),
    action: varchar("action", { length: 60 }).notNull(),
    entity: varchar("entity", { length: 40 }).notNull(),
    entityId: varchar("entity_id", { length: 40 }),
    summary: varchar("summary", { length: 255 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("activity_log_created_idx").on(t.createdAt)],
);

/* ───────────── Affiliate program ───────────── */
// Partners (approved customer accounts) refer orders with a link or their code. What they earn and how big a
// discount they may give their customers are set at three levels (the program, the partner's group, the partner),
// each with exceptions per product; the partner picks their customers' discount within that limit. Commissions
// follow the order like loyalty points do (src/lib/affiliates.ts, src/lib/affiliate-terms.ts).

export const COMMISSION_KINDS = ["percent", "fixed"] as const;

export const affiliateGroups = mysqlTable("affiliate_groups", {
  id: id(),
  name: varchar("name", { length: 80 }).notNull(),
  description: varchar("description", { length: 255 }).notNull().default(""),
  /** New partners join this group. */
  isDefault: boolean("is_default").notNull().default(false),
  /** The group's own commission and discount limit; null = the program's. Values as in affiliate_rules. */
  commissionKind: mysqlEnum("commission_kind", COMMISSION_KINDS),
  commissionValue: int("commission_value"),
  /** The biggest discount its partners may give their customers, in hundredths of a percent (2000 = 20%). */
  maxDiscount: int("max_discount"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const affiliates = mysqlTable(
  "affiliates",
  {
    id: id(),
    customerId: int("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    status: mysqlEnum("status", ["pending", "approved", "rejected", "suspended"]).notNull().default("pending"),
    /** Typed at checkout (and in links shared before link tokens). Never the same as a discount code. */
    code: varchar("code", { length: 32 }).notNull(),
    /** The random text in their links (?ref=...), which says nothing about who they are. Made when they first open the portal. */
    linkToken: varchar("link_token", { length: 32 }),
    groupId: int("group_id").references(() => affiliateGroups.id, { onDelete: "set null" }),
    /** The name customers and the team see (a channel or shop name). */
    name: varchar("name", { length: 120 }).notNull(),
    website: varchar("website", { length: 255 }),
    /** From the application: where and how they'd promote. */
    audience: text("audience"),
    paypalEmail: varchar("paypal_email", { length: 191 }),
    /** The partner's own commission and discount limit, set by the team; null = their group's. */
    commissionKind: mysqlEnum("commission_kind", COMMISSION_KINDS),
    commissionValue: int("commission_value"),
    maxDiscount: int("max_discount"),
    /** The discount the partner chose for their customers, in hundredths of a percent; null = the biggest allowed. */
    customerDiscount: int("customer_discount"),
    /** Staff only. */
    notes: text("notes"),
    approvedAt: datetime("approved_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("affiliates_customer_uq").on(t.customerId), uniqueIndex("affiliates_code_uq").on(t.code), uniqueIndex("affiliates_link_token_uq").on(t.linkToken), index("affiliates_status_idx").on(t.status)],
);

export const affiliateRules = mysqlTable(
  "affiliate_rules",
  {
    id: id(),
    /** "program", "group:<id>" or "partner:<id>". The ids are repeated as foreign keys so rules go with their group or partner. */
    scope: varchar("scope", { length: 24 }).notNull(),
    groupId: int("group_id").references(() => affiliateGroups.id, { onDelete: "cascade" }),
    affiliateId: int("affiliate_id").references(() => affiliates.id, { onDelete: "cascade" }),
    productId: int("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** null = inherit from the level above (the program's null means not in the program). */
    visible: boolean("visible"),
    commissionKind: mysqlEnum("commission_kind", COMMISSION_KINDS),
    /** percent: hundredths of a percent (1000 = 10%); fixed: cents per unit. */
    commissionValue: int("commission_value"),
    /** The lowest price the partner's customers can pay for this product; null = the level's discount limit decides. */
    priceCents: int("price_cents"),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("affiliate_rules_scope_product_uq").on(t.scope, t.productId)],
);

export const affiliateClicks = mysqlTable(
  "affiliate_clicks",
  {
    id: id(),
    affiliateId: int("affiliate_id")
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    clicks: int("clicks").notNull().default(0),
  },
  (t) => [uniqueIndex("affiliate_clicks_day_uq").on(t.affiliateId, t.day)],
);

export const affiliatePayouts = mysqlTable(
  "affiliate_payouts",
  {
    id: id(),
    affiliateId: int("affiliate_id")
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    method: mysqlEnum("method", ["paypal", "store_credit"]).notNull(),
    amountCents: int("amount_cents").notNull(),
    status: mysqlEnum("status", ["requested", "paid", "rejected"]).notNull().default("requested"),
    paypalEmail: varchar("paypal_email", { length: 191 }),
    /** The PayPal transaction ID, or the store-credit code. */
    reference: varchar("reference", { length: 191 }),
    note: varchar("note", { length: 255 }),
    processedBy: int("processed_by").references(() => adminUsers.id, { onDelete: "set null" }),
    paidAt: datetime("paid_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("affiliate_payouts_affiliate_idx").on(t.affiliateId), index("affiliate_payouts_status_idx").on(t.status)],
);

export interface CommissionLine {
  productId: number | null;
  name: string;
  qty: number;
  /** The line's price after its share of the order discount. */
  baseCents: number;
  kind: (typeof COMMISSION_KINDS)[number];
  value: number;
  cents: number;
}

export const affiliateCommissions = mysqlTable(
  "affiliate_commissions",
  {
    id: id(),
    affiliateId: int("affiliate_id")
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    /** Set on order commissions (one per order); adjustments have none. */
    orderId: int("order_id").references(() => orders.id, { onDelete: "cascade" }),
    kind: mysqlEnum("kind", ["order", "adjustment"]).notNull().default("order"),
    amountCents: int("amount_cents").notNull(),
    status: mysqlEnum("status", ["pending", "approved", "paid", "reversed"]).notNull().default("pending"),
    lines: jsonCol<CommissionLine[]>("lines"),
    note: varchar("note", { length: 255 }),
    payoutId: int("payout_id").references(() => affiliatePayouts.id, { onDelete: "set null" }),
    approvedAt: datetime("approved_at"),
    /** When a commission already paid out was taken back with an adjustment, so it's only taken back once. */
    clawedBackAt: datetime("clawed_back_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("affiliate_commissions_order_uq").on(t.orderId),
    index("affiliate_commissions_affiliate_idx").on(t.affiliateId, t.status),
    index("affiliate_commissions_payout_idx").on(t.payoutId),
  ],
);

/* ───────────── Guides, redirects & content patches ───────────── */

export const GUIDE_SECTIONS = ["dma", "fuser", "input", "reference"] as const;
export const GUIDE_KINDS = ["guide", "comparison", "glossary"] as const;

/** Setup and reference guides at /guides/<slug> (src/lib/guides.ts). The body is GitHub-flavoured Markdown. */
export const guides = mysqlTable(
  "guides",
  {
    id: id(),
    slug: varchar("slug", { length: 160 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    seoTitle: varchar("seo_title", { length: 160 }),
    /** Meta description and the summary on guide cards. */
    description: varchar("description", { length: 320 }).notNull().default(""),
    section: mysqlEnum("section", GUIDE_SECTIONS).notNull(),
    kind: mysqlEnum("kind", GUIDE_KINDS).notNull().default("guide"),
    body: mediumtext("body").notNull(),
    coverUrl: varchar("cover_url", { length: 500 }),
    coverAlt: varchar("cover_alt", { length: 255 }).notNull().default(""),
    /** Product slugs the guide is about, all from one product family. */
    relatedProducts: jsonCol<string[]>("related_products"),
    status: mysqlEnum("status", ["draft", "published"]).notNull().default("draft"),
    /** Who last checked the guide against the hardware, and when ("Last reviewed"). */
    reviewedBy: varchar("reviewed_by", { length: 120 }),
    reviewedAt: datetime("reviewed_at"),
    /** When the guide is due for its next review: 6 months after publishing or the last review. */
    reviewDue: datetime("review_due"),
    publishedAt: datetime("published_at"),
    /** Last change to the title, description or body: sitemap lastmod and JSON-LD dateModified. */
    contentUpdatedAt: datetime("content_updated_at"),
    sortOrder: int("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("guides_slug_uq").on(t.slug), index("guides_status_idx").on(t.status, t.section)],
);

/** Earlier versions of a guide, one per save that changed its title or body. The newest 20 are kept. */
export const guideRevisions = mysqlTable(
  "guide_revisions",
  {
    id: id(),
    guideId: int("guide_id")
      .notNull()
      .references(() => guides.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    body: mediumtext("body").notNull(),
    /** Null when a content patch wrote it. */
    savedBy: int("saved_by").references(() => adminUsers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("guide_revisions_guide_idx").on(t.guideId, t.createdAt)],
);

/** Old URLs of renamed products, categories and guides; their pages redirect (308) to the new slug. */
export const slugRedirects = mysqlTable(
  "slug_redirects",
  {
    id: id(),
    kind: mysqlEnum("kind", ["product", "category", "guide"]).notNull(),
    oldSlug: varchar("old_slug", { length: 160 }).notNull(),
    newSlug: varchar("new_slug", { length: 160 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("slug_redirects_old_uq").on(t.kind, t.oldSlug)],
);

export interface ContentPatchLog {
  applied: string[];
  skipped: string[];
}

/** Content patches (content/patches/*.json) already applied to this database, with what each one changed. */
export const contentPatches = mysqlTable("content_patches", {
  id: varchar("id", { length: 120 }).primaryKey(),
  description: varchar("description", { length: 255 }).notNull().default(""),
  log: jsonCol<ContentPatchLog>("log"),
  appliedAt: timestamp("applied_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
