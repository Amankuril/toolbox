import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from '#core/middlewares/rateLimit.js';
import { validate } from '#core/middlewares/validate.js';
import { pincode } from '#core/validation/common.js';
import { pincodeService } from '#services/pincode/pincode.service.js';
import { ok } from '#core/utils/response.js';
import { adminManagementRoutes, adminSelfRoutes } from '#modules/admins/admin.routes.js';
import { requireSection } from '#modules/admins/permissions.js';
import { authenticate, requireApprovedVendor } from '#modules/auth/auth.middleware.js';
import authRoutes from '#modules/auth/auth.routes.js';
import { adminBannerRoutes, publicBannerRoutes } from '#modules/banners/banner.routes.js';
import { adminBlogRoutes, publicBlogRoutes } from '#modules/blog/blog.routes.js';
import { cartRoutes } from '#modules/cart/cart.routes.js';
import { adminCouponRoutes, userCouponRoutes, vendorCouponRoutes } from '#modules/coupons/coupon.routes.js';
import { sellerCustomerRoutes, userChatRoutes, vendorLeadRoutes } from '#modules/leads/leads.routes.js';
import { wishlistInsightRoutes, wishlistRoutes } from '#modules/wishlist/wishlist.routes.js';
import { adminHomeRoutes, publicHomeRoutes } from '#modules/home/home.routes.js';
import { publicImageSearchRoutes } from '#modules/search/imageSearch.routes.js';
import { seoAuditRoutes } from '#modules/seo/seo.routes.js';
import { adminWalletRoutes, userWalletRoutes } from '#modules/wallet/wallet.routes.js';
import { actAsStore } from '#modules/store/store.service.js';
import { storeSettingsRoutes } from '#modules/store/store.routes.js';
import { adminCategoryRoutes, publicCategoryRoutes, vendorCategoryRoutes } from '#modules/categories/category.routes.js';
import { dashboardService } from '#modules/dashboard/dashboard.service.js';
import { adminMediaRouter, mediaUploadRouter } from '#modules/media/media.routes.js';
import { manualOrderRoutes, publicPayRoutes } from '#modules/orders/manual.routes.js';
import {
  adminPaymentRequestRoutes,
  publicPaymentRequestRoutes,
  userPaymentRequestRoutes,
} from '#modules/paymentRequests/paymentRequest.routes.js';
import { adminAnalyticsRoutes, publicTrackRoutes, sellerAnalyticsRoutes } from '#modules/analytics/analytics.routes.js';
import { enquiryRoutes, publicEnquiryRoutes } from '#modules/enquiries/enquiry.routes.js';
import { adminPageRoutes, publicPageRoutes } from '#modules/pages/page.routes.js';
import { publicPickupRoutes, sellerPickupRoutes } from '#modules/pickup/pickup.routes.js';
import { adminOrderRoutes, userOrderRoutes, vendorOrderRoutes } from '#modules/orders/order.routes.js';
import { adminProductImportRoutes, vendorProductImportRoutes } from '#modules/products/imports/import.routes.js';
import { adminProductRoutes, publicProductRoutes, vendorProductRoutes } from '#modules/products/product.routes.js';
import { adminQuoteRoutes, userQuoteRoutes, vendorQuoteRoutes } from '#modules/quotes/quote.routes.js';
import {
  adminReviewRoutes,
  publicReviewFeedRoutes,
  publicReviewRoutes,
  userReviewRoutes,
  userStoreReviewRoutes,
} from '#modules/reviews/review.routes.js';
import { storeStats } from '#modules/products/store.stats.js';
import { adminSettingsRoutes, publicSettingsRoutes } from '#modules/settings/settings.routes.js';
import { adminShippingRoutes, publicShippingRoutes, userShippingRoutes, vendorShippingRoutes } from '#modules/shipping/shipping.routes.js';
import { adminUserRoutes, userSelfRoutes } from '#modules/users/user.routes.js';
import { adminVendorRoutes, publicStoreRoutes, vendorSelfRoutes } from '#modules/vendors/vendor.routes.js';

/**
 * /api/v1
 *   /auth     OTP (user, vendor), admin login, refresh, logout
 *   /public   anonymous storefront data
 *   /user     signed-in customer
 *   /vendor   signed-in seller
 *   /admin    signed-in admin
 */
const sellerSeoAudit = seoAuditRoutes({ scope: (req) => ({ vendorId: req.auth.id }) });
const sellerWishlists = wishlistInsightRoutes({ scope: (req) => ({ vendorId: req.auth.id }) });
const sellerEnquiries = enquiryRoutes({ scope: (req) => ({ vendorId: req.auth.id }) });
// Sellers and the house store make orders from their own products only.
const sellerManualOrders = manualOrderRoutes({ scope: (req) => ({ vendorId: req.auth.id }) });

export function buildRoutes() {
  const api = Router();

  api.use('/auth', authRoutes);

  const publicApi = Router()
    .use('/settings', publicSettingsRoutes)
    .use('/categories', publicCategoryRoutes)
    .use('/products', publicProductRoutes)
    .use('/products', publicReviewRoutes)
    .use('/products', publicEnquiryRoutes)
    .get('/stats', async (_req, res) => {
      res.set('Cache-Control', 'public, max-age=600');
      ok(res, await storeStats());
    })
    .use('/stores', publicStoreRoutes)
    .use('/banners', publicBannerRoutes)
    .use('/shipping', publicShippingRoutes)
    .use('/pay', publicPayRoutes)
    .use('/payment-requests', publicPaymentRequestRoutes)
    .use('/pages', publicPageRoutes)
    .use('/blog', publicBlogRoutes)
    .use('/reviews', publicReviewFeedRoutes)
    .use('/pickup-points', publicPickupRoutes)
    .use('/track', publicTrackRoutes)
    .use('/image-search', publicImageSearchRoutes)
    .use('/home', publicHomeRoutes)
    .get(
      '/pincodes/:pincode',
      rateLimit({ keyPrefix: 'pincode', points: 30, duration: 60 }),
      validate({ params: z.object({ pincode }) }),
      async (req, res) => {
        res.set('Cache-Control', 'public, max-age=86400');
        ok(res, await pincodeService.lookup(req.params.pincode));
      },
    );
  api.use('/public', publicApi);

  const userApi = Router()
    .use(authenticate('user'))
    .use(userSelfRoutes)
    .use('/cart', cartRoutes)
    .use('/wishlist', wishlistRoutes)
    .use('/coupons', userCouponRoutes)
    .use('/wallet', userWalletRoutes)
    .use('/orders', userOrderRoutes)
    .use('/payment-requests', userPaymentRequestRoutes)
    .use('/quotes', userQuoteRoutes)
    .use('/products', userReviewRoutes)
    .use('/store-review', userStoreReviewRoutes)
    .use(userShippingRoutes)
    .use(userChatRoutes)
    .use('/media', mediaUploadRouter());
  api.use('/user', userApi);

  const vendorApi = Router()
    .use(authenticate('vendor'))
    // Open while the application is in progress or under review: the account, the setup wizard and its uploads.
    .use(vendorSelfRoutes)
    .use('/media', mediaUploadRouter())
    // Everything else (the seller panel) waits for admin approval.
    .use(requireApprovedVendor)
    .get('/dashboard', async (req, res) => ok(res, await dashboardService.vendor(req.auth.id)))
    .use('/categories', vendorCategoryRoutes)
    .use('/products', vendorProductRoutes)
    .use('/product-imports', vendorProductImportRoutes)
    .use('/orders', vendorOrderRoutes)
    .use('/manual-orders', sellerManualOrders)
    .use('/pickup', sellerPickupRoutes)
    .use('/quotes', vendorQuoteRoutes)
    .use('/coupons', vendorCouponRoutes)
    .use('/customers', sellerCustomerRoutes)
    .use('/analytics', sellerAnalyticsRoutes)
    .use('/enquiries', sellerEnquiries)
    .use('/wishlists', sellerWishlists)
    .use('/seo-audit', sellerSeoAudit)
    .use('/leads', vendorLeadRoutes)
    .use(vendorShippingRoutes);
  api.use('/vendor', vendorApi);

  // The platform's own store: the seller routes, run as the house store by admins with "store" access.
  const storeApi = Router()
    .use(storeSettingsRoutes)
    .get('/dashboard', async (req, res) => ok(res, await dashboardService.vendor(req.auth.id)))
    .use('/categories', vendorCategoryRoutes)
    .use('/products', vendorProductRoutes)
    .use('/product-imports', vendorProductImportRoutes)
    .use('/orders', vendorOrderRoutes)
    .use('/manual-orders', sellerManualOrders)
    .use('/pickup', sellerPickupRoutes)
    .use('/quotes', vendorQuoteRoutes)
    .use('/coupons', vendorCouponRoutes)
    .use('/customers', sellerCustomerRoutes)
    .use('/analytics', sellerAnalyticsRoutes)
    .use('/enquiries', sellerEnquiries)
    .use('/wishlists', sellerWishlists)
    .use('/seo-audit', sellerSeoAudit)
    .use('/leads', vendorLeadRoutes)
    .use(vendorShippingRoutes)
    .use('/media', mediaUploadRouter());

  // Every admin section is guarded: reads need view access, changes need manage (see admins/permissions.js).
  const adminApi = Router()
    .use(authenticate('admin'))
    .use(adminSelfRoutes)
    .get('/dashboard', requireSection('dashboard'), async (_req, res) => ok(res, await dashboardService.admin()))
    .use('/analytics', requireSection('dashboard'), adminAnalyticsRoutes)
    .use('/admins', adminManagementRoutes)
    .use('/vendors', requireSection('vendors', { readableBy: ['products'], readablePath: /^\/(?:[0-9a-f]{24})?$/i }), adminVendorRoutes)
    // Sending a coupon to customers (Coupons & offers) needs to list them, nothing more,
    // as does asking a customer for a custom payment (Orders).
    .use('/users', requireSection('customers', { readableBy: ['marketing', 'orders'], readablePath: /^\/?$/ }), adminUserRoutes)
    .use('/categories', requireSection('categories', { readableBy: ['products'] }), adminCategoryRoutes)
    .use('/products', requireSection('products'), adminProductRoutes)
    .use('/product-imports', requireSection('products'), adminProductImportRoutes)
    .use('/orders', requireSection('orders'), adminOrderRoutes)
    .use('/manual-orders', requireSection('orders'), manualOrderRoutes({ scope: () => ({}) }))
    .use('/payment-requests', requireSection('orders'), adminPaymentRequestRoutes)
    .use('/enquiries', requireSection('orders'), enquiryRoutes({ scope: () => ({}) }))
    .use('/wishlists', requireSection('customers'), wishlistInsightRoutes({ scope: () => ({}) }))
    .use('/wallets', requireSection('customers'), adminWalletRoutes)
    .use('/seo-audit', requireSection('products'), seoAuditRoutes({ scope: () => ({}), site: true }))
    .use(['/shipments', '/shipping'], requireSection('orders'))
    .use('/quotes', requireSection('quotes'), adminQuoteRoutes)
    .use('/reviews', requireSection('reviews'), adminReviewRoutes)
    .use('/banners', requireSection('banners'), adminBannerRoutes)
    .use('/home-sections', requireSection('banners'), adminHomeRoutes)
    // The banner form lists coupons to attach to an exit offer.
    .use('/coupons', requireSection('marketing', { readableBy: ['banners'] }), adminCouponRoutes)
    // Uploading is part of whichever section the file is for (banners, categories, branding…);
    // browsing and deleting the library is its own permission.
    .use('/media', requireSection('media', { writeMethods: ['DELETE'] }), adminMediaRouter())
    .use('/settings', requireSection('settings'), adminSettingsRoutes)
    .use('/pages', requireSection('content'), adminPageRoutes)
    .use('/blog', requireSection('content'), adminBlogRoutes)
    .use('/store', requireSection('store'), actAsStore, storeApi)
    .use(adminShippingRoutes);
  api.use('/admin', adminApi);

  return api;
}
