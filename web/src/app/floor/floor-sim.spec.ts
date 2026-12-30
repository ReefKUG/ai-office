import { DEPARTMENTS, type TaskStatus, type TaskSummary } from '../core/models';
import { FloorSim } from './floor-sim';
import { findRoute, type PlaceId } from './layout';

const task = (id: string, status: TaskStatus): TaskSummary => ({
  id,
  specId: `${id}-spec`,
  status,
  loop: 0,
  totalCostUsd: 0,
  title: id,
  createdAt: '',
  updatedAt: '',
});

const office = () => {
  const sim = new FloorSim();
  sim.hire('build');
  sim.hire('review');
  return sim;
};

describe('FloorSim', () => {
  it('puts existing tasks in place without anyone walking', () => {
    const sim = office();
    sim.syncTasks([task('a', 'REVIEWING'), task('b', 'PASSED')]);
    expect(sim.docs.get('a')!.place).toBe('review');
    expect(sim.docs.get('b')!.place).toBe('archive');
    expect(sim.busy).toBe(false);
  });

  it('has reception carry a new task to Build and walk back', () => {
    const sim = office();
    sim.syncTasks([]);
    sim.syncTasks([task('a', 'BUILDING')]);
    sim.tick(0.1);
    expect(sim.walkers.get('reception')!.carrying?.taskId).toBe('a');
    sim.settle();
    expect(sim.docs.get('a')).toMatchObject({ place: 'build', carried: false, next: [] });
    expect(sim.isAtDesk('reception')).toBe(true);
  });

  it('carries a task through every stop, even when statuses change faster than people walk', () => {
    const sim = office();
    sim.syncTasks([task('a', 'BUILDING')]);
    sim.syncTasks([task('a', 'REVIEWING')]);
    sim.syncTasks([task('a', 'BUILDING')]);
    expect(sim.docs.get('a')!.next).toEqual(['review', 'build']);
    sim.settle();
    expect(sim.docs.get('a')!.place).toBe('build');
  });

  it('does not queue a stop twice while the task is on its way', () => {
    const sim = office();
    sim.syncTasks([task('a', 'BUILDING')]);
    for (let i = 0; i < 5; i++) {
      sim.syncTasks([task('a', 'REVIEWING')]);
      sim.tick(0.1);
    }
    expect(sim.docs.get('a')!.next).toEqual(['review']);
  });

  it('brings a task back to reception when it needs an answer, and on to the next room after it', () => {
    const sim = office();
    sim.hire('research');
    sim.hire('product');
    sim.syncTasks([]);
    for (const [status, place] of [
      ['RESEARCHING', 'research'],
      ['CHOOSING_IDEA', 'reception'],
      ['SPECIFYING', 'product'],
    ] as const) {
      sim.syncTasks([task('a', status)]);
      sim.settle();
      expect(sim.docs.get('a')!.place).toBe(place);
    }
  });

  it('moves the document by itself when nobody works there', () => {
    const sim = office();
    sim.syncTasks([task('a', 'DELIVERING')]);
    sim.syncTasks([task('a', 'PASSED')]);
    sim.tick(0.1);
    expect(sim.docs.get('a')!.place).toBe('archive');
  });

  it('lets you change your mind halfway', () => {
    const sim = office();
    sim.sendYouTo('delivery');
    sim.tick(1);
    sim.sendYouTo('research');
    sim.settle();
    expect(sim.walkers.get('you')!.node).toBe('research:boss');
  });
});

describe('floor plan', () => {
  it('connects every room', () => {
    const places: PlaceId[] = ['reception', 'archive', ...DEPARTMENTS.map((d) => d.id)];
    for (const place of places) {
      expect(findRoute('reception:desk', `${place}:visit`).at(-1)).toBe(`${place}:visit`);
      expect(findRoute('reception:desk', `${place}:boss`).at(-1)).toBe(`${place}:boss`);
    }
  });
});
