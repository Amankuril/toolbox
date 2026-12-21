import { z } from 'zod';
import { hexColor, imageRef } from '#core/validation/common.js';
import { deliverySlabsSchema } from '#modules/shipping/delivery.slabs.js';

/** Blocks the home page is built from (see the homepage group). */
export const HOME_SECTION_KINDS = [
  'products',
  'departmentRails',
  'offers',
  'strip',
  'partsFinder',
  'brands',
  'stats',
  'howItWorks',
  'sellCta',
  'reviews',
  'blog',
];
/** The kinds that existed before `knownKinds` was stored: a saved layout without it knew only these. */
export const LEGACY_HOME_SECTION_KINDS = HOME_SECTION_KINDS.slice(0, 9);
export const HOME_PRODUCT_SOURCES = ['featured', 'bulk', 'newest', 'discount', 'category'];

function homeSection(id, kind, fields = {}) {
  return { id, kind, enabled: true, title: '', subtitle: '', source: 'featured', category: null, rows: 1, shuffle: true, count: 3, ...fields };
}

export const THEME_MODULES = ['user', 'vendor', 'admin'];
export const RADIUS_SCALE = ['none', 'sm', 'md', 'lg', 'xl'];

/** The code from a verification <meta> tag: the bare value, or pulled out of the pasted tag. */
const verificationCode = z
  .string()
  .trim()
  .max(300)
  .transform((v) => v.match(/content\s*=\s*["']([^"']+)["']/i)?.[1] ?? v)
  .pipe(z.string().regex(/^[\w.-]*$/, 'Paste the code from the verification tag'));

const moduleBrand = z.object({ logo: imageRef.nullable(), favicon: imageRef.nullable() });

const moduleTheme = z.object({
  primary: hexColor,
  secondary: hexColor,
  accent: hexColor,
  radius: z.enum(RADIUS_SCALE),
});

/**
 * Every admin-editable setting group, with its schema and default.
 * Secrets (API keys) never live here; they stay in the environment.
 */
export const SETTINGS = {
  branding: {
    schema: z.object({
      siteName: z.string().trim().min(1).max(60),
      tagline: z.string().trim().max(160),
      supportEmail: z.union([z.literal(''), z.email()]),
      supportPhone: z.string().trim().max(20),
      // Each module (storefront, seller panel, admin panel) has its own logo and browser-tab icon.
      modules: z.object({ user: moduleBrand, vendor: moduleBrand, admin: moduleBrand }),
    }),
    defaults: {
      siteName: 'ToolsHubs',
      tagline: 'Tools for a greener tomorrow',
      supportEmail: '',
      supportPhone: '',
      modules: {
        user: { logo: null, favicon: null },
        vendor: { logo: null, favicon: null },
        admin: { logo: null, favicon: null },
      },
    },
  },

  theme: {
    schema: z.object({ user: moduleTheme, vendor: moduleTheme, admin: moduleTheme }),
    defaults: {
      user: { primary: '#1e5b38', secondary: '#10241a', accent: '#f5c518', radius: 'md' },
      vendor: { primary: '#1e5b38', secondary: '#10241a', accent: '#f5c518', radius: 'md' },
      admin: { primary: '#1e5b38', secondary: '#0c1a13', accent: '#f5c518', radius: 'md' },
    },
  },

  storage: {
    schema: z.object({
      // ON → Cloudinary, OFF → local disk (nginx-served in production).
      cloudinaryEnabled: z.boolean(),
    }),
    defaults: { cloudinaryEnabled: false },
  },

  payments: {
    schema: z.object({
      razorpayEnabled: z.boolean(),
      codEnabled: z.boolean(),
      /** Orders above this value (paise) cannot use cash on delivery. 0 = no limit. */
      codMaxOrderValue: z.number().int().min(0),
      /** Pay part online now (Razorpay), the rest in cash to the courier. Needs Razorpay. */
      partialEnabled: z.boolean(),
      /** Share charged up front, in percent. */
      partialAdvancePercent: z.number().int().min(5).max(90),
      /** Offered only for orders at or above this total (paise). 0 = every order. */
      partialMinOrderValue: z.number().int().min(0),
      /** Most the courier may collect on delivery (paise). 0 = no limit. */
      partialMaxBalance: z.number().int().min(0),
      /** EMI through Razorpay (card and cardless EMI must be on in the Razorpay dashboard too). */
      emiEnabled: z.boolean(),
      /** Smallest order offered EMI, in paise (banks usually start at ₹3,000). */
      emiMinOrderValue: z.number().int().min(0),
      /** For the EMI calculator: typical yearly bank interest per tenure. Banks set the real rate at payment. */
      emiPlans: z
        .array(z.object({ months: z.number().int().min(2).max(60), rate: z.number().min(0).max(60) }))
        .max(12)
        .refine((plans) => new Set(plans.map((p) => p.months)).size === plans.length, 'Each tenure once'),
      /** Tenures shown as no-cost EMI (the seller or bank absorbs the interest). */
      noCostMonths: z.array(z.number().int().min(2).max(60)).max(6),
      /** Refund straight away when an item is cancelled. Off: an admin reviews and refunds from the order page. */
      autoRefundOnCancel: z.boolean(),
    }),
    defaults: {
      razorpayEnabled: false,
      codEnabled: true,
      codMaxOrderValue: 0,
      autoRefundOnCancel: true,
      partialEnabled: false,
      partialAdvancePercent: 20,
      partialMinOrderValue: 0,
      partialMaxBalance: 0,
      emiEnabled: false,
      emiMinOrderValue: 300_000,
      emiPlans: [
        { months: 3, rate: 15 },
        { months: 6, rate: 15 },
        { months: 9, rate: 16 },
        { months: 12, rate: 16 },
        { months: 18, rate: 16 },
        { months: 24, rate: 16 },
      ],
      noCostMonths: [],
    },
  },

  shipping: {
    schema: z.object({
      /** Delivery fee by order value (after coupon): from/to slabs with a flat fee each. Empty = free. See delivery.slabs.js. */
      deliverySlabs: deliverySlabsSchema,
      /** Book shipments with Shipmozo. Needs SHIPMOZO_* on the server. */
      shipmozoEnabled: z.boolean(),
      /** Push confirmed orders to Shipmozo automatically (background job) instead of waiting for an admin. */
      autoCreateShipments: z.boolean(),
      /** After pushing, ask Shipmozo to pick a courier using the panel's Settings > Auto assign rules. */
      autoAssignCourier: z.boolean(),
      /** Refuse checkout when Shipmozo reports a seller → customer pincode pair as not serviceable. */
      blockUnserviceable: z.boolean(),
      /** Fallback package used when a product has no shipping weight/dimensions. */
      defaultPackage: z.object({
        weightGrams: z.number().int().min(1).max(500_000),
        lengthCm: z.number().min(1).max(500),
        widthCm: z.number().min(1).max(500),
        heightCm: z.number().min(1).max(500),
      }),
    }),
    defaults: {
      deliverySlabs: [],
      shipmozoEnabled: false,
      autoCreateShipments: false,
      autoAssignCourier: false,
      blockUnserviceable: false,
      defaultPackage: { weightGrams: 500, lengthCm: 20, widthCm: 15, heightCm: 10 },
    },
  },

  analytics: {
    schema: z.object({
      // Google Analytics 4 web stream ID. Public by design (it ships in the page); empty = analytics off.
      gaMeasurementId: z.union([
        z.literal(''),
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^G-[A-Z0-9]{4,16}$/, 'Use the Measurement ID from GA4, like G-AB12CD34EF'),
      ]),
    }),
    defaults: { gaMeasurementId: '' },
  },

  /**
   * Search and social titles/descriptions. Templates fill {site}, {name}, {brand}, {price}, {category}, {city};
   * a product's or category's own SEO fields win over these.
   */
  seo: {
    schema: z.object({
      home: z.object({
        title: z.string().trim().max(160),
        description: z.string().trim().max(320),
        keywords: z.string().trim().max(500),
        ogTitle: z.string().trim().max(120),
        ogDescription: z.string().trim().max(300),
        ogImage: imageRef.nullable(),
      }),
      product: z.object({ title: z.string().trim().max(160), description: z.string().trim().max(320) }),
      category: z.object({ title: z.string().trim().max(160), description: z.string().trim().max(320) }),
      store: z.object({ title: z.string().trim().max(160), description: z.string().trim().max(320) }),
      blog: z.object({ title: z.string().trim().max(160), description: z.string().trim().max(320) }),
      // Search Console / Bing Webmaster Tools ownership codes. Pasting the whole <meta> tag works too.
      verification: z.object({ google: verificationCode, bing: verificationCode }),
      /** Who the site is, for search engines' knowledge panels: other spellings of the name, social profiles. */
      organization: z.object({
        alternateNames: z.string().trim().max(300),
        sameAs: z.array(z.url().max(300)).max(10),
      }),
    }),
    defaults: {
      home: {
        title: '{site} — Buy Tools, Machinery & Spare Parts Online in India',
        description:
          'Buy tools, agricultural machinery, power tools and spare parts online from verified sellers across India. Bulk pricing, quotes for businesses, COD and EMI.',
        keywords: '',
        ogTitle: '',
        ogDescription: '',
        ogImage: null,
      },
      product: { title: '{name} | {site}', description: 'Buy {name} online at the best price in India on {site}.' },
      category: {
        title: '{name} | {site}',
        description: 'Shop {name} online at {site}: compare prices from reviewed sellers, with bulk pricing and quotes.',
      },
      store: { title: '{name} | {site}', description: 'Shop tools, machinery and spare parts from {name}{city} on {site}.' },
      blog: {
        title: 'Blog: buying guides, tips and news | {site}',
        description: 'Buying guides, how-tos and news about tools, farm machinery and spare parts from the {site} team.',
      },
      verification: { google: '', bing: '' },
      organization: { alternateNames: '', sameAs: [] },
    },
  },

  /** Storefront touches. "N people bought this recently" only ever shows real orders. */
  storefront: {
    schema: z.object({
      recentBuyersEnabled: z.boolean(),
      /** Window counted, in days. */
      recentBuyersDays: z.number().int().min(1).max(365),
      /** Hidden below this many buyers (a "1 person bought this" badge does more harm than good). */
      recentBuyersMin: z.number().int().min(1).max(10_000),
      /** Sign-in pop-up for visitors who aren't signed in (they can close it). */
      loginPopupEnabled: z.boolean(),
      /** Seconds on the site before it opens. */
      loginPopupDelaySeconds: z.number().int().min(0).max(120),
      /** After it's closed, days before it's shown again to that browser. */
      loginPopupRepeatDays: z.number().int().min(1).max(365),
      /** Compulsory: no close button or "Continue as guest"; visitors must sign in to use the store. */
      loginPopupRequired: z.boolean(),
    }),
    defaults: {
      recentBuyersEnabled: true,
      recentBuyersDays: 30,
      recentBuyersMin: 3,
      loginPopupEnabled: true,
      loginPopupDelaySeconds: 4,
      loginPopupRepeatDays: 3,
      loginPopupRequired: false,
    },
  },

  /**
   * Home page below the hero, top to bottom. Product sections pull from a source and can show 1–3
   * rows that scroll sideways together; the other kinds are the page's fixed blocks, which the admin
   * can move or hide.
   */
  homepage: {
    schema: z.object({
      sections: z
        .array(
          z.object({
            id: z.string().trim().min(1).max(40),
            kind: z.enum(HOME_SECTION_KINDS),
            enabled: z.boolean(),
            title: z.string().trim().max(80),
            subtitle: z.string().trim().max(160),
            source: z.enum(HOME_PRODUCT_SOURCES),
            category: z.string().regex(/^[0-9a-f]{24}$/i).nullable(),
            rows: z.number().int().min(1).max(3),
            shuffle: z.boolean(),
            /** departmentRails: how many top-level departments get a row each. */
            count: z.number().int().min(1).max(12),
          }),
        )
        .max(40)
        .refine((list) => new Set(list.map((s) => s.id)).size === list.length, 'Each section once')
        .refine((list) => list.every((s) => s.kind !== 'products' || s.source !== 'category' || s.category), 'Pick a category for each category section'),
      // Block kinds this layout was saved with, so blocks added to the site later are slotted in once
      // (settings.service upgradeHomepage) instead of staying hidden on stores that saved a layout before.
      knownKinds: z.array(z.string()).max(40),
    }),
    defaults: {
      sections: [
        homeSection('parts-finder', 'partsFinder'),
        homeSection('offers', 'offers'),
        homeSection('featured', 'products', { title: 'Featured', source: 'featured' }),
        homeSection('bulk', 'products', { title: 'Bulk deals', subtitle: 'The more you buy, the lower the price per unit', source: 'bulk' }),
        homeSection('strip', 'strip'),
        homeSection('new-in', 'products', { title: 'New in', source: 'newest', shuffle: false }),
        homeSection('departments', 'departmentRails', { count: 3 }),
        homeSection('brands', 'brands', { title: 'Brands' }),
        homeSection('stats', 'stats'),
        homeSection('reviews', 'reviews', { title: 'What our customers say' }),
        homeSection('how-it-works', 'howItWorks'),
        homeSection('blog', 'blog', { title: 'From the blog', subtitle: 'Buying guides, tips and news for farms and workshops' }),
        homeSection('sell', 'sellCta'),
      ],
      knownKinds: HOME_SECTION_KINDS,
    },
  },

  moderation: {
    schema: z.object({
      autoApproveVendors: z.boolean(),
      autoApproveCategories: z.boolean(),
      autoApproveProducts: z.boolean(),
    }),
    defaults: { autoApproveVendors: false, autoApproveCategories: false, autoApproveProducts: false },
  },
};

export const SETTING_KEYS = Object.keys(SETTINGS);
