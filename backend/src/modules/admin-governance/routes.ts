import type { FastifyInstance } from 'fastify';
import { adminOpsRoutes } from './ops-routes.js';
import { adminClinicalTicketsRoutes } from './clinical-tickets-routes.js';
import { adminCatalogSeoRoutes } from './catalog-seo-routes.js';
import { adminMasterDataCouponsRoutes } from './master-data-coupons-routes.js';

export async function adminGovernanceRoutes(app: FastifyInstance) {
  await app.register(adminOpsRoutes);
  await app.register(adminClinicalTicketsRoutes);
  await app.register(adminCatalogSeoRoutes);
  await app.register(adminMasterDataCouponsRoutes);
}
