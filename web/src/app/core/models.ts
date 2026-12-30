import type { TaskSummary } from '../../../../docs/office-contracts';

// The API's own types, shared with the backend. Never redefine them here.
export type * from '../../../../docs/office-contracts';

export type DepartmentId =
  | 'research'
  | 'product'
  | 'architecture'
  | 'build'
  | 'review'
  | 'delivery';

export interface DepartmentProfile {
  id: DepartmentId;
  name: string;
  color: string;
  job: string;
  closed: string; // shown when the API says the department isn't active
}

export const DEPARTMENTS: DepartmentProfile[] = [
  {
    id: 'research',
    name: 'Research',
    color: '#5b8dd6',
    job: 'Searches the web for what people need now, and suggests three products. You pick one.',
    closed: 'Research is closed.',
  },
  {
    id: 'product',
    name: 'Product',
    color: '#c77dba',
    job: 'Turns the idea into a spec with rules that can be checked. You approve it before anything is built.',
    closed: 'Product is closed.',
  },
  {
    id: 'architecture',
    name: 'Architecture',
    color: '#4fa79a',
    job: 'Plans the files and functions, so Build can write without guessing.',
    closed: 'Architecture is closed.',
  },
  {
    id: 'build',
    name: 'Build',
    color: '#e08a4a',
    job: 'Writes the code, and rewrites it when Review sends it back.',
    closed: 'Build is closed.',
  },
  {
    id: 'review',
    name: 'Review',
    color: '#8c86ea',
    job: 'Checks the code against the spec and runs tests in Docker. Always a different provider than Build.',
    closed: 'Review is closed.',
  },
  {
    id: 'delivery',
    name: 'Delivery',
    color: '#7fb24f',
    job: 'Opens a pull request with the approved code. Works without an LLM.',
    closed: 'Delivery is closed. Set GITHUB_REPO in .env and approved code will leave as a pull request.',
  },
];

export const profileOf = (id: string): DepartmentProfile | undefined =>
  DEPARTMENTS.find((d) => d.id === id);

// Same number as BUDGET_CAP_USD in src/config.ts. The API doesn't expose it yet.
export const BUDGET_CAP_USD = 1;

export type Tone = 'working' | 'waiting' | 'done' | 'failed' | 'stuck';

export const isFinished = (task: TaskSummary): boolean =>
  task.status === 'PASSED' || task.status.startsWith('FAILED');

// The task stands still until you answer.
export const needsAnswer = (task: TaskSummary): boolean =>
  task.status === 'CHOOSING_IDEA' || task.status === 'APPROVING_SPEC';

export const toneOf = (task: TaskSummary): Tone => {
  if (task.error) return 'stuck';
  if (needsAnswer(task)) return 'waiting';
  if (task.status === 'PASSED') return 'done';
  return isFinished(task) ? 'failed' : 'working';
};

export const statusText = (task: TaskSummary): string => {
  if (task.error) return 'Stuck, needs a retry';
  switch (task.status) {
    case 'RESEARCHING':
      return 'Searching for ideas';
    case 'CHOOSING_IDEA':
      return 'Pick an idea';
    case 'SPECIFYING':
      return task.specNote ? 'Changing the spec' : 'Writing the spec';
    case 'APPROVING_SPEC':
      return 'Approve the spec';
    case 'DESIGNING':
      return 'Planning the app';
    case 'BUILDING':
      return task.loop > 0 ? `Fixing the code, round ${task.loop + 1}` : 'Writing the code';
    case 'REVIEWING':
      return `Reviewing round ${task.loop}`;
    case 'DELIVERING':
      return 'Opening a pull request';
    case 'PASSED':
      return 'Approved';
    case 'FAILED_BUDGET':
      return 'Stopped at the budget';
    case 'FAILED_MAX_LOOPS':
      return 'Not approved after the last round';
  }
};

export const usd = (value: number): string => `$${value.toFixed(value >= 1 ? 2 : 4)}`;
