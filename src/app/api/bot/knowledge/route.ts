// Live store facts for the Discord bot's AI assistant (discord-bot/ai.py): every product on sale with its price and
// stock, shipping, payment methods, the setup discount, the FAQ and every policy. Same data the shop shows, refreshed the same way.
// Authenticated with BOT_API_KEY as a bearer token.

import { faqGroups } from "@/data/faq";
import { authorizedBot } from "@/lib/bot-api";
import { getCatalog, getPublicSettings } from "@/lib/catalog/server";
import { getLegalDoc, LEGAL_DOCS, type LegalSlug } from "@/lib/legal";
import { MAX_QTY, STOCK_LABEL } from "@/lib/catalog/types";
import { shippingRateText } from "@/lib/shipping";
import { site } from "@/lib/site";
import { fillTokens } from "@/lib/tokens";
import { formatPrice } from "@/lib/utils";
import { WARRANTY_MONTHS } from "@/lib/warranty";

export async function GET(req: Request) {
  if (!authorizedBot(req)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const policySlugs = Object.keys(LEGAL_DOCS) as LegalSlug[];
  const [{ products, categories }, settings, policies] = await Promise.all([getCatalog(), getPublicSettings(), Promise.all(policySlugs.map(getLegalDoc))]);
  return Response.json({
    store: { name: site.name, url: site.url, currency: site.currency, supportEmail: settings.supportEmail },
    shipping: {
      flatFee: settings.flatShipping,
      freeOver: settings.freeShippingThreshold,
      // Shipping by weight, when it's set up (the flat fee then isn't charged), and the sentence that says it either way.
      byWeight: settings.shippingTiers.map((t) => ({ upToGrams: t.upToGrams, price: t.price })),
      summary: `Free on orders over ${formatPrice(settings.freeShippingThreshold)}. Below that, ${shippingRateText(settings)}, shown at checkout before paying.`,
    },
    // "razorpay" plus the card networks it takes, and "paypal" / "crypto" only while they're switched on.
    payments: settings.payments,
    setupDiscountPercent: settings.setupDiscountPercent,
    unpaidOrderHoldHours: settings.reservationHours,
    categories: categories.map((c) => ({ name: c.label, blurb: c.blurb })),
    products: products.map((p) => ({
      name: p.name,
      url: `${site.url}/product/${p.slug}`,
      category: p.categoryLabel,
      tagline: p.tagline,
      price: p.price,
      compareAt: p.compareAt ?? null,
      badge: p.badge ?? null,
      stock: STOCK_LABEL[p.status],
      // Most a customer can buy in one order right now, as checkout enforces it. Exact stock isn't shared.
      maxPerOrder: Math.min(MAX_QTY, p.maxQty ?? MAX_QTY),
      option: p.option ?? null,
      warrantyMonths: WARRANTY_MONTHS,
      rating: p.reviewCount ? { average: p.rating, reviews: p.reviewCount } : null,
      summary: p.summary,
      highlights: p.highlights,
      specs: p.specs,
      inTheBox: p.inTheBox,
    })),
    faq: faqGroups.flatMap((g) => g.items.map((i) => ({ topic: g.label, q: i.q, a: fillTokens(i.a, { settings }) }))),
    // Every policy in full, as its page shows it (the text saved in the admin, or its draft), with links made absolute.
    // The assistant answers returns, refunds, warranty, shipping and terms questions from these, so a policy edit reaches it.
    policies: policySlugs.map((slug, i) => ({
      name: LEGAL_DOCS[slug],
      url: `${site.url}/legal/${slug}`,
      text: fillTokens(policies[i].body, { settings }).replaceAll("](/", `](${site.url}/`),
    })),
    pages: {
      shop: `${site.url}/shop`,
      setupBuilder: `${site.url}/shop#build`,
      faq: `${site.url}/faq`,
      support: `${site.url}/support`,
      account: `${site.url}/account/login`,
      refundPolicy: `${site.url}/legal/refunds`,
    },
  });
}
