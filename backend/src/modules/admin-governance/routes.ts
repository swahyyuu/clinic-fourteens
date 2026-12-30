import type { FastifyInstance } from 'fastify';
import { adminOpsRoutes } from './ops-routes.js';
import { adminClinicalTicketsRoutes } from './clinical-tickets-routes.js';
import { adminCatalogSeoRoutes } from './catalog-seo-routes.js';
import { adminMasterDataCouponsRoutes } from './master-data-coupons-routes.js';
import { adminStaffRoutes } from './staff-routes.js';
import { adminPrivacyDevRoutes } from './privacy-dev-routes.js';
import { adminAnalyticsReportsAuditRoutes } from './analytics-reports-audit-routes.js';
import { adminReviewsRoutes } from './reviews-routes.js';
import { adminDiscountsRoutes } from './discounts-routes.js';

export async function adminGovernanceRoutes(app: FastifyInstance) {
  await app.register(adminOpsRoutes);
  await app.register(adminClinicalTicketsRoutes);
  await app.register(adminCatalogSeoRoutes);
  await app.register(adminMasterDataCouponsRoutes);
  await app.register(adminStaffRoutes);
  await app.register(adminPrivacyDevRoutes);
  await app.register(adminAnalyticsReportsAuditRoutes);
  await app.register(adminReviewsRoutes);
  await app.register(adminDiscountsRoutes);
}
