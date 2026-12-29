import type { FastifyInstance } from 'fastify';
import { adminOpsRoutes } from './ops-routes.js';
import { adminClinicalTicketsRoutes } from './clinical-tickets-routes.js';

export async function adminGovernanceRoutes(app: FastifyInstance) {
  await app.register(adminOpsRoutes);
  await app.register(adminClinicalTicketsRoutes);
}
