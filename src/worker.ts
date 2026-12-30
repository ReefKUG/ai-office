import { Worker } from "bullmq";
import { prisma } from "./db.js";
import { advanceTask, isFinal, isWaiting } from "./orchestrator.js";
import { updateTask } from "./store.js";
import { closeQueue, connection, enqueueAdvance, QUEUE_NAME, type AdvanceJob } from "./queue.js";

// Background process: takes "advance" jobs from Redis and runs one task step per job.
// All the decisions (which department, which LLM) happen inside advanceTask.
// Run with: pnpm worker

const worker = new Worker<AdvanceJob>(
  QUEUE_NAME,
  async (job) => {
    const task = await advanceTask(job.data.taskId);
    console.log(`[worker] task ${task.id} → ${task.status} ($${task.totalCostUsd.toFixed(4)} total)`);

    if (isFinal(task)) {
      console.log(`[worker] task ${task.id} finished after ${task.loop} loop(s)`);
      return;
    }
    if (isWaiting(task)) {
      console.log(`[worker] task ${task.id} waits for a person`);
      return;
    }
    await enqueueAdvance(task.id);
  },
  { connection, concurrency: 3 },
);

// After the last attempt, save why on the task: it keeps its status and waits for
// POST /tasks/:id/retry, instead of looking like it's still running.
worker.on("failed", async (job, err) => {
  console.error(`[worker] job ${job?.id} for task ${job?.data.taskId} failed (attempt ${job?.attemptsMade}): ${err.message}`);
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  await updateTask(job.data.taskId, { error: err.message }).catch((dbError: Error) => {
    console.error(`[worker] could not save the error: ${dbError.message}`);
  });
});

console.log(`[worker] listening on queue "${QUEUE_NAME}"`);

// Ctrl+C: let running jobs finish, then close connections.
process.on("SIGINT", async () => {
  console.log("[worker] shutting down…");
  await worker.close();
  await closeQueue();
  await prisma.$disconnect();
  process.exit(0);
});
