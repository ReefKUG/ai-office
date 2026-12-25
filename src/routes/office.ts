import type { FastifyPluginAsync } from "fastify";
import { getDepartments, getStats } from "../stats.js";

// Office-wide data for the dashboard: who works here, and what it all costs.
export const officeRoutes: FastifyPluginAsync = async (app) => {
  app.get("/departments", async () => getDepartments());
  app.get("/stats", async () => getStats());
};
