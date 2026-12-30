import { prisma } from "./db.js";
import { DEPARTMENTS, GITHUB_REPO, PRICES, type Department } from "./config.js";
import type { DepartmentInfo, OfficeStats } from "../docs/office-contracts.js";

// Read-only numbers for the dashboard. All of them are computed by Postgres from LlmCall and Task.

export const getStats = async (): Promise<OfficeStats> => {
  const [byDepartment, byStatus, passed, stuck] = await Promise.all([
    prisma.llmCall.groupBy({
      by: ["department", "provider", "model"],
      _count: true,
      _sum: { costUsd: true, inputTokens: true, outputTokens: true },
      _avg: { durationMs: true },
      orderBy: { department: "asc" },
    }),
    prisma.task.groupBy({ by: ["status"], _count: true }),
    prisma.task.aggregate({ where: { status: "PASSED" }, _avg: { totalCostUsd: true, loop: true } }),
    prisma.task.count({ where: { error: { not: null } } }),
  ]);

  const departments = byDepartment.map((row) => ({
    department: row.department,
    provider: row.provider,
    model: row.model,
    calls: row._count,
    inputTokens: row._sum.inputTokens ?? 0,
    outputTokens: row._sum.outputTokens ?? 0,
    costUsd: row._sum.costUsd?.toNumber() ?? 0,
    avgDurationMs: Math.round(row._avg.durationMs ?? 0),
  }));

  return {
    totalCostUsd: Number(departments.reduce((sum, d) => sum + d.costUsd, 0).toFixed(6)),
    tasksByStatus: Object.fromEntries(byStatus.map((row) => [row.status, row._count])),
    stuckTasks: stuck,
    avgCostPerPassedTaskUsd: passed._avg.totalCostUsd?.toNumber() ?? null,
    avgLoopsPerPassedTask: passed._avg.loop,
    departments,
  };
};

// Which departments do real work today. Delivery works without an LLM, so it has no model.
export const getDepartments = (): DepartmentInfo[] => {
  const active: Partial<Record<Department, boolean>> = {
    research: true, product: true, architecture: true, build: true, review: true, delivery: GITHUB_REPO !== "",
  };
  return (Object.keys(DEPARTMENTS) as Department[]).map((department) => {
    const info = { department, active: active[department] ?? false };
    if (department === "delivery") return info;
    const { provider, model } = DEPARTMENTS[department];
    return { ...info, provider, model, pricePerMillionTokens: PRICES[model] };
  });
};
