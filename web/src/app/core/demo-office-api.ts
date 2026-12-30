import { Injectable } from '@angular/core';
import { defer, type Observable, of, throwError } from 'rxjs';
import { DEMO_FILES, DEMO_TESTS, demoPage } from './demo-product';
import type {
  DepartmentInfo,
  Idea,
  LlmCallInfo,
  OfficeStats,
  Task,
  TaskDetails,
  TaskStatus,
  TaskSummary,
} from './models';
import { type Brief, OfficeApi, type Preview } from './office-api';

// A pretend backend with the same behaviour as the real one, on timers. Every number is made up.

const STEP_MS: Partial<Record<TaskStatus, number>> = {
  RESEARCHING: 6000,
  SPECIFYING: 5500,
  DESIGNING: 5500,
  BUILDING: 7000,
  REVIEWING: 6500,
  DELIVERING: 4500,
};

type LlmDepartment = 'research' | 'product' | 'architecture' | 'build' | 'review';

const MODELS: Record<LlmDepartment, { provider: string; model: string; price: { input: number; output: number }; tokens: [number, number] }> = {
  research: { provider: 'google', model: 'gemini-3.6-flash', price: { input: 1.5, output: 7.5 }, tokens: [520, 1900] },
  product: { provider: 'openai', model: 'gpt-4o', price: { input: 2.5, output: 10 }, tokens: [610, 480] },
  architecture: { provider: 'anthropic', model: 'claude-opus-5', price: { input: 5, output: 25 }, tokens: [980, 760] },
  build: { provider: 'anthropic', model: 'claude-sonnet-5', price: { input: 2, output: 10 }, tokens: [1900, 5400] },
  review: { provider: 'openai', model: 'gpt-4o', price: { input: 2.5, output: 10 }, tokens: [7200, 900] },
};

export const DEMO_GOAL = 'Three of us are going on a trip. I want an easy way to split what we spend.';

interface Scenario {
  goal: string;
  ideas: Idea[];
  description: string;
  acceptanceCriteria: string[];
  hasApp: boolean;
}

const TRIP: Scenario = {
  goal: DEMO_GOAL,
  ideas: [
    {
      title: 'Trip Split',
      pitch: 'Everyone adds what they paid, and the app says who pays whom.',
      why: 'Sample finding: people want to settle up in as few payments as possible.',
    },
    {
      title: 'Kitty',
      pitch: 'A shared pot: everyone puts in the same amount and the app tracks what is left.',
      why: 'Sample finding: some groups would rather pay ahead than settle afterwards.',
    },
    {
      title: 'Bill by Bill',
      pitch: 'Split one restaurant bill by what each person ordered.',
      why: 'Sample finding: uneven bills cause more arguments than shared ones.',
    },
  ],
  description:
    'A web app for a group on a trip. You list the people, add each expense with who paid and who shares it, and see the few payments that make everyone even.',
  acceptanceCriteria: [
    'An amount must be above 0, with at most 2 decimals',
    'An expense can be shared by some of the group',
    'Splitting 100 by 3 loses no cents',
    'The payments bring everyone to exactly zero',
    'An expense can be edited and deleted',
    'A person who is part of an expense cannot be removed',
  ],
  hasApp: true,
};

const PLANTS: Scenario = {
  goal: 'I keep forgetting to water my plants.',
  ideas: [{ title: 'Watering Round', pitch: 'Shows which plants need water today.', why: 'Sample finding.' }],
  description: 'A list of plants, each with its own watering rhythm, sorted by what is due.',
  acceptanceCriteria: ['Plants due today come first', 'Marking a plant as watered moves its next date'],
  hasApp: false,
};

const MEALS: Scenario = {
  ...PLANTS,
  goal: 'Plan a week of dinners.',
  ideas: [{ title: 'Seven Dinners', pitch: 'A weekly dinner plan with a shopping list.', why: 'Sample finding.' }],
  description: 'A weekly dinner plan that turns into one shopping list.',
  acceptanceCriteria: ['The same ingredient appears once, with its amounts added up'],
};

interface DemoTask extends TaskDetails {
  scenario: Scenario;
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
    this.finish(this.add(MEALS, 'RESEARCHING'), 'FAILED_MAX_LOOPS', 3);
    this.finish(this.add(TRIP, 'RESEARCHING'), 'PASSED', 2);

    const plants = this.add(PLANTS, 'RESEARCHING');
    this.plan(plants);
    plants.task.status = 'BUILDING';
    plants.breakReview = true;
    this.schedule(plants);

    setTimeout(() => this.schedule(this.add(TRIP, 'RESEARCHING')), 3500);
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
    const info: DepartmentInfo[] = (Object.keys(MODELS) as LlmDepartment[]).map((department) => {
      const { provider, model, price } = MODELS[department];
      return { department, active: true, provider, model, pricePerMillionTokens: price };
    });
    return of([...info, { department: 'delivery', active: true }]);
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
        departments: (Object.keys(MODELS) as LlmDepartment[]).map((department) => {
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

  // The demo always works on the same goal: that is the one it has an app for.
  create({ research }: Brief) {
    return defer(() => {
      const item = this.add(TRIP, research ? 'RESEARCHING' : 'SPECIFYING');
      this.schedule(item);
      return of({ ...item.task });
    });
  }

  retry(id: string) {
    return this.change(id, (item) => {
      if (!item.task.error) throw new Error('Nothing to retry');
      item.task.error = undefined;
      item.breakReview = false;
    });
  }

  chooseIdea(id: string, index: number) {
    return this.change(id, ({ task }) => {
      if (task.status !== 'CHOOSING_IDEA') throw new Error('Not waiting for an idea');
      task.ideaIndex = index;
      task.status = 'SPECIFYING';
    });
  }

  answerSpec(id: string, changes?: string) {
    return this.change(id, ({ task }) => {
      if (task.status !== 'APPROVING_SPEC') throw new Error('No spec to approve');
      task.specNote = changes;
      task.status = changes ? 'SPECIFYING' : 'DESIGNING';
    });
  }

  preview(id: string): Preview | null {
    return this.all.get(id)?.scenario.hasApp ? { html: demoPage() } : null;
  }

  private change(id: string, edit: (item: DemoTask) => void): Observable<Task> {
    return defer(() => {
      const item = this.all.get(id);
      if (!item) throw new Error('Not found');
      edit(item);
      this.schedule(item);
      return of({ ...item.task });
    });
  }

  private add(scenario: Scenario, status: TaskStatus) {
    const id = `demo-${this.nextId++}`;
    const now = new Date().toISOString();
    const task: TaskSummary = {
      id,
      goal: scenario.goal,
      status,
      loop: 0,
      totalCostUsd: 0,
      title: scenario.goal,
      createdAt: now,
      updatedAt: now,
    };
    const item: DemoTask = {
      task,
      codes: [],
      reviews: [],
      llmCalls: [],
      scenario,
      failFirst: scenario.hasApp,
      breakReview: false,
    };
    this.all.set(id, item);
    return item;
  }

  private finish(item: DemoTask, status: 'PASSED' | 'FAILED_MAX_LOOPS', loops: number) {
    this.plan(item);
    for (let i = 1; i <= loops; i++) {
      this.build(item);
      this.review(item, status === 'PASSED' && i === loops);
    }
    item.task.status = status;
  }

  private plan(item: DemoTask) {
    this.research(item);
    item.task.ideaIndex = 0;
    this.specify(item);
    this.design(item);
  }

  private schedule(item: DemoTask) {
    const wait = STEP_MS[item.task.status];
    if (!wait) return; // finished, or waiting for you
    setTimeout(() => {
      this.advance(item);
      item.task.updatedAt = new Date().toISOString();
      if (!item.task.error) this.schedule(item);
    }, wait);
  }

  private advance(item: DemoTask) {
    const { task } = item;
    switch (task.status) {
      case 'RESEARCHING':
        this.research(item);
        task.status = 'CHOOSING_IDEA';
        return;
      case 'SPECIFYING':
        this.specify(item);
        task.status = 'APPROVING_SPEC';
        return;
      case 'DESIGNING':
        this.design(item);
        task.status = 'BUILDING';
        return;
      case 'BUILDING':
        this.build(item);
        task.status = 'REVIEWING';
        return;
      case 'REVIEWING': {
        if (item.breakReview) {
          task.error = 'Docker is not running, so Review could not run the tests.';
          return;
        }
        const passed = !(item.failFirst && task.loop === 1);
        this.review(item, passed);
        task.status = passed ? 'DELIVERING' : 'BUILDING';
        return;
      }
      default:
        task.status = 'PASSED';
    }
  }

  private research(item: DemoTask) {
    const { task, scenario } = item;
    task.researchId = `${task.id}-research`;
    item.research = { id: task.researchId, type: 'research', goal: scenario.goal, ideas: scenario.ideas, sources: [] };
    this.call(item, 'research');
  }

  private specify(item: DemoTask) {
    const { task, scenario } = item;
    const idea = scenario.ideas[task.ideaIndex ?? 0];
    task.specId = `${task.id}-spec-${item.llmCalls.length}`;
    task.title = idea.title;
    item.spec = {
      id: task.specId,
      type: 'spec',
      kind: 'app',
      title: idea.title,
      description: scenario.description,
      acceptanceCriteria: [...scenario.acceptanceCriteria, ...(task.specNote ? [`Your change: ${task.specNote}`] : [])],
    };
    this.call(item, 'product');
  }

  private design(item: DemoTask) {
    const { task } = item;
    task.designId = `${task.id}-design`;
    item.design = {
      id: task.designId,
      type: 'design',
      specId: task.specId!,
      summary: 'One page. All amounts are whole cents, and the rules live apart from the screen so they can be tested.',
      files: [
        { path: 'index.html', purpose: 'The page and its forms' },
        { path: 'styles.css', purpose: 'The look, on a phone and on a desktop' },
        { path: 'logic.js', purpose: 'Every rule and calculation, without touching the page' },
        { path: 'ui.js', purpose: 'Draws the state and handles clicks' },
      ],
      decisions: ['Largest debt pays the largest credit first, so there are few payments'],
    };
    this.call(item, 'architecture');
  }

  private build(item: DemoTask) {
    const { task, scenario } = item;
    task.loop++;
    const id = `${task.id}-code-${task.loop}`;
    item.codes.push({
      id,
      type: 'code',
      specId: task.specId!,
      revision: task.loop,
      files: scenario.hasApp
        ? DEMO_FILES
        : [{ path: 'logic.js', content: '// Demo office: the real Build department writes this file.' }],
    });
    this.call(item, 'build', { codeId: id });
  }

  private review(item: DemoTask, passed: boolean) {
    const { task } = item;
    const id = `${task.id}-review-${task.loop}`;
    item.reviews.push({
      id,
      type: 'review',
      specId: task.specId!,
      codeId: item.codes.at(-1)!.id,
      passed,
      feedback: passed
        ? 'Every rule in the spec is met and the tests pass.'
        : 'One rule in the spec fails. Fix it and send the code back.',
      tests: item.scenario.hasApp ? DEMO_TESTS : '// Demo office: the real Review department writes tests here.',
      testOutput: passed ? 'tests 6, pass 6, fail 0' : 'tests 6, pass 5, fail 1',
    });
    this.call(item, 'review', { reviewId: id });
  }

  private call(item: DemoTask, department: LlmDepartment, link: Pick<LlmCallInfo, 'codeId' | 'reviewId'> = {}) {
    const { provider, model, price, tokens } = MODELS[department];
    const [inputTokens, outputTokens] = tokens;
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
      durationMs: 4000 + outputTokens * 4,
      createdAt: new Date().toISOString(),
      ...link,
    });
    item.task.totalCostUsd += costUsd;
  }
}
