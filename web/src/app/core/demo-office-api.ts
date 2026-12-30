import { Injectable } from '@angular/core';
import { defer, of, throwError } from 'rxjs';
import type {
  DepartmentInfo,
  LlmCallInfo,
  OfficeStats,
  TaskDetails,
  TaskSummary,
} from './models';
import { type Brief, OfficeApi } from './office-api';

// A pretend backend with the same behaviour as the real one, on timers. Every number is made up.

const STEP_MS = { BUILDING: 6500, REVIEWING: 6500, DELIVERING: 4500 };

const MODELS = {
  build: { provider: 'anthropic', model: 'claude-sonnet-5', price: { input: 2, output: 10 } },
  review: { provider: 'openai', model: 'gpt-4o', price: { input: 2.5, output: 10 } },
};

export const SAMPLE_BRIEFS: Brief[] = [
  {
    title: 'Slugify a title',
    description: 'A TypeScript function slugify(text: string): string that makes a URL slug.',
    acceptanceCriteria: [
      'Lowercases the text',
      'Replaces spaces and punctuation with a single dash',
      'Has no dash at the start or end',
    ],
  },
  {
    title: 'Group items by key',
    description: 'A TypeScript function groupBy(items, getKey) returning a Map of arrays.',
    acceptanceCriteria: ['Keeps the original order inside each group', 'An empty list returns an empty Map'],
  },
  {
    title: 'Retry with backoff',
    description: 'A TypeScript function retry(fn, attempts) that waits longer after each failure.',
    acceptanceCriteria: ['Returns the first successful result', 'Throws the last error when every attempt fails'],
  },
];

const codeFor = (title: string, revision: number) =>
  `// Demo office: no model wrote this.\n// ${title}, revision ${revision}\n\n` +
  (title === SAMPLE_BRIEFS[0].title
    ? `export const slugify = (text: string): string =>\n  text\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, "-")${revision > 1 ? '\n    .replace(/^-|-$/g, "")' : ''};\n`
    : `export const run = () => {\n  // the real Build department returns working code here\n};\n`);

interface DemoTask extends TaskDetails {
  failFirst: boolean;
  breakReview: boolean;
}

@Injectable()
export class DemoOfficeApi extends OfficeApi {
  readonly demo = true;
  private readonly all = new Map<string, DemoTask>();
  private nextId = 1;

  constructor() {
    super();
    this.finished('FizzBuzz function', 'PASSED', 1);
    this.finished('Parse a CSV line', 'PASSED', 2);
    this.finished('Natural sort', 'FAILED_MAX_LOOPS', 3);
    this.finished('Debounce helper', 'PASSED', 1);
    this.open(SAMPLE_BRIEFS[0], { failFirst: true });
    setTimeout(() => this.open(SAMPLE_BRIEFS[1]), 5000);
    setTimeout(() => this.open(SAMPLE_BRIEFS[2], { breakReview: true }), 15000);
  }

  tasks() {
    return defer(() => of([...this.all.values()].map((t) => ({ ...t.task })).reverse()));
  }

  details(id: string) {
    return defer(() => {
      const found = this.all.get(id);
      return found ? of(structuredClone(found)) : throwError(() => new Error('Not found'));
    });
  }

  departments() {
    const info: DepartmentInfo[] = [
      { department: 'research', active: false, provider: 'google', model: 'gemini-3.6-flash' },
      { department: 'product', active: false, provider: 'openai', model: 'gpt-4o' },
      { department: 'architecture', active: false, provider: 'anthropic', model: 'claude-opus-5' },
      { department: 'build', active: true, provider: 'anthropic', model: 'claude-sonnet-5', pricePerMillionTokens: MODELS.build.price },
      { department: 'review', active: true, provider: 'openai', model: 'gpt-4o', pricePerMillionTokens: MODELS.review.price },
      { department: 'delivery', active: true },
    ];
    return of(info);
  }

  stats() {
    return defer(() => {
      const items = [...this.all.values()];
      const calls = items.flatMap((t) => t.llmCalls);
      const passed = items.filter((t) => t.task.status === 'PASSED');
      const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
      const tasksByStatus: OfficeStats['tasksByStatus'] = {};
      for (const { task } of items) {
        tasksByStatus[task.status] = (tasksByStatus[task.status] ?? 0) + 1;
      }
      const stats: OfficeStats = {
        totalCostUsd: sum(calls.map((c) => c.costUsd)),
        tasksByStatus,
        stuckTasks: items.filter((t) => t.task.error).length,
        avgCostPerPassedTaskUsd: passed.length
          ? sum(passed.map((t) => t.task.totalCostUsd)) / passed.length
          : null,
        avgLoopsPerPassedTask: passed.length ? sum(passed.map((t) => t.task.loop)) / passed.length : null,
        departments: (['build', 'review'] as const).map((department) => {
          const own = calls.filter((c) => c.department === department);
          return {
            department,
            provider: MODELS[department].provider,
            model: MODELS[department].model,
            calls: own.length,
            inputTokens: sum(own.map((c) => c.inputTokens)),
            outputTokens: sum(own.map((c) => c.outputTokens)),
            costUsd: sum(own.map((c) => c.costUsd)),
            avgDurationMs: own.length ? sum(own.map((c) => c.durationMs)) / own.length : 0,
          };
        }),
      };
      return of(stats);
    });
  }

  create(brief: Brief) {
    return defer(() => of({ ...this.open(brief).task }));
  }

  retry(id: string) {
    return defer(() => {
      const found = this.all.get(id);
      if (!found?.task.error) return throwError(() => new Error('Nothing to retry'));
      found.task.error = undefined;
      found.breakReview = false;
      this.schedule(found);
      return of({ ...found.task });
    });
  }

  private open(brief: Brief, options: Partial<Pick<DemoTask, 'failFirst' | 'breakReview'>> = {}) {
    const task = this.add(brief, options);
    this.schedule(task);
    return task;
  }

  private add(brief: Brief, options: Partial<Pick<DemoTask, 'failFirst' | 'breakReview'>> = {}) {
    const id = `demo-${this.nextId++}`;
    const now = new Date().toISOString();
    const summary: TaskSummary = {
      id,
      specId: `${id}-spec`,
      status: 'BUILDING',
      loop: 0,
      totalCostUsd: 0,
      title: brief.title,
      createdAt: now,
      updatedAt: now,
    };
    const item: DemoTask = {
      task: summary,
      spec: { id: summary.specId, type: 'spec', ...brief },
      codes: [],
      reviews: [],
      llmCalls: [],
      failFirst: false,
      breakReview: false,
      ...options,
    };
    this.all.set(id, item);
    return item;
  }

  private finished(title: string, status: 'PASSED' | 'FAILED_MAX_LOOPS', loops: number) {
    const item = this.add({ title, description: `A TypeScript function: ${title}.`, acceptanceCriteria: ['Behaves as described'] });
    for (let i = 1; i <= loops; i++) {
      this.build(item);
      this.review(item, status === 'PASSED' && i === loops);
    }
    item.task.status = status;
  }

  private schedule(item: DemoTask) {
    const status = item.task.status;
    if (status !== 'BUILDING' && status !== 'REVIEWING' && status !== 'DELIVERING') return;
    setTimeout(() => {
      this.advance(item);
      item.task.updatedAt = new Date().toISOString();
      if (!item.task.error) this.schedule(item);
    }, STEP_MS[status]);
  }

  private advance(item: DemoTask) {
    const { task } = item;
    if (task.status === 'BUILDING') {
      this.build(item);
      task.status = 'REVIEWING';
    } else if (task.status === 'REVIEWING') {
      if (item.breakReview) {
        task.error = 'Docker is not running, so Review could not run the tests.';
        return;
      }
      const passed = !(item.failFirst && task.loop === 1);
      this.review(item, passed);
      task.status = passed ? 'DELIVERING' : 'BUILDING';
    } else {
      task.status = 'PASSED';
    }
  }

  private build(item: DemoTask) {
    const { task } = item;
    task.loop++;
    const id = `${task.id}-code-${task.loop}`;
    item.codes.push({
      id,
      type: 'code',
      specId: task.specId,
      revision: task.loop,
      code: codeFor(task.title, task.loop),
    });
    this.call(item, 'build', { codeId: id }, 420 + task.loop * 160, 260);
  }

  private review(item: DemoTask, passed: boolean) {
    const { task } = item;
    const id = `${task.id}-review-${task.loop}`;
    item.reviews.push({
      id,
      type: 'review',
      specId: task.specId,
      codeId: item.codes.at(-1)!.id,
      passed,
      feedback: passed
        ? 'Every acceptance criterion is covered and the tests pass.'
        : 'One acceptance criterion fails. Fix it and send the code back.',
      tests: '// Demo office: the real Review department writes tests here.',
      testOutput: passed ? 'tests 3, pass 3, fail 0' : 'tests 3, pass 2, fail 1',
    });
    this.call(item, 'review', { reviewId: id }, 640, 190);
  }

  private call(
    item: DemoTask,
    department: 'build' | 'review',
    link: Pick<LlmCallInfo, 'codeId' | 'reviewId'>,
    inputTokens: number,
    outputTokens: number,
  ) {
    const { provider, model, price } = MODELS[department];
    const costUsd = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
    item.llmCalls.push({
      id: `${item.task.id}-call-${item.llmCalls.length + 1}`,
      department,
      provider,
      model,
      inputTokens,
      outputTokens,
      usageEstimated: false,
      costUsd,
      durationMs: STEP_MS[department === 'build' ? 'BUILDING' : 'REVIEWING'],
      createdAt: new Date().toISOString(),
      ...link,
    });
    item.task.totalCostUsd += costUsd;
  }
}
