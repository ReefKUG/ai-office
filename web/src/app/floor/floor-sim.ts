import type { TaskSummary } from '../core/models';
import { findRoute, nodeAt, type PlaceId } from './layout';

// Moves people and documents around the floor. Plain TypeScript, no Angular and no drawing.
// The API only says "task X is now REVIEWING"; this turns that into someone carrying a folder.

export interface Walker {
  id: PlaceId | 'you';
  x: number;
  y: number;
  node: string; // last point reached
  route: string[]; // points still ahead
  facingLeft: boolean;
  carrying?: Doc;
}

export interface Doc {
  taskId: string;
  place: PlaceId; // where it lies, or where it was picked up
  next: PlaceId[]; // places it still has to be carried to
  carried: boolean;
}

const SPEED = 3.6; // tiles per second

export const placeOf = (task: Pick<TaskSummary, 'status'>): PlaceId => {
  switch (task.status) {
    case 'RESEARCHING':
      return 'research';
    case 'CHOOSING_IDEA':
    case 'APPROVING_SPEC':
      return 'reception'; // waits there for you
    case 'SPECIFYING':
      return 'product';
    case 'DESIGNING':
      return 'architecture';
    case 'BUILDING':
      return 'build';
    case 'REVIEWING':
      return 'review';
    case 'DELIVERING':
      return 'delivery';
    default:
      return 'archive';
  }
};

export class FloorSim {
  readonly walkers = new Map<Walker['id'], Walker>();
  readonly docs = new Map<string, Doc>();
  private started = false;

  constructor() {
    this.hire('reception');
    this.walkers.set('you', this.walkerAt('you', 'reception:boss'));
  }

  hire(place: PlaceId) {
    if (!this.walkers.has(place)) this.walkers.set(place, this.walkerAt(place, `${place}:desk`));
  }

  // The first list is the state of the office when you walk in: nothing is carried for it.
  syncTasks(tasks: TaskSummary[]) {
    const ids = new Set(tasks.map((t) => t.id));
    for (const doc of this.docs.values()) {
      if (!ids.has(doc.taskId) && !doc.carried) this.docs.delete(doc.taskId);
    }
    for (const task of [...tasks].reverse()) {
      const target = placeOf(task);
      const doc = this.docs.get(task.id);
      if (!doc) {
        this.docs.set(task.id, {
          taskId: task.id,
          place: this.started ? 'reception' : target,
          next: this.started ? [target] : [],
          carried: false,
        });
      } else if ((doc.next.at(-1) ?? doc.place) !== target) {
        doc.next.push(target);
      }
    }
    this.started = true;
  }

  // Works mid-walk too: finish the current stretch, then turn.
  sendYouTo(place: PlaceId) {
    const you = this.walkers.get('you')!;
    const goal = `${place}:boss`;
    const from = you.route[0] ?? you.node;
    const onward = findRoute(from, goal);
    you.route = you.route.length ? [from, ...onward] : onward;
  }

  get busy(): boolean {
    return (
      [...this.walkers.values()].some((w) => w.route.length > 0) ||
      [...this.docs.values()].some((d) => d.next.length > 0)
    );
  }

  // The person who works at `place` is in their chair.
  isAtDesk(place: PlaceId): boolean {
    const walker = this.walkers.get(place);
    return !!walker && !walker.route.length && walker.node === `${place}:desk`;
  }

  tick(seconds: number) {
    for (const doc of this.docs.values()) this.handOff(doc);
    for (const walker of this.walkers.values()) this.walk(walker, seconds);
  }

  // Skips the walking: for reduced motion, and after the browser tab was in the background.
  settle() {
    for (let i = 0; i < 2000 && this.busy; i++) this.tick(0.25);
  }

  private handOff(doc: Doc) {
    if (doc.carried || !doc.next.length) return;
    const carrier = this.walkers.get(doc.place);
    if (!carrier) {
      doc.place = doc.next.shift()!; // nobody works here, e.g. a closed department
      return;
    }
    if (!this.isAtDesk(doc.place)) return;
    doc.carried = true;
    carrier.carrying = doc;
    carrier.route = findRoute(carrier.node, `${doc.next[0]}:visit`);
  }

  private walk(walker: Walker, seconds: number) {
    if (!walker.route.length) return;
    const waiting = [...this.docs.values()].filter((d) => d.place === walker.id && d.next.length && !d.carried).length;
    let left = seconds * SPEED * (waiting ? 1.7 : 1);

    while (left > 0 && walker.route.length) {
      const goal = nodeAt(walker.route[0]);
      const dx = goal.x - walker.x;
      const dy = goal.y - walker.y;
      const distance = Math.hypot(dx, dy);
      if (Math.abs(dx - dy) > 0.01) walker.facingLeft = dx - dy < 0;
      if (distance > left) {
        walker.x += (dx / distance) * left;
        walker.y += (dy / distance) * left;
        return;
      }
      left -= distance;
      walker.x = goal.x;
      walker.y = goal.y;
      walker.node = walker.route.shift()!;
      if (!walker.route.length) this.arrive(walker);
    }
  }

  private arrive(walker: Walker) {
    const doc = walker.carrying;
    if (!doc) return;
    doc.place = doc.next.shift()!;
    doc.carried = false;
    walker.carrying = undefined;
    walker.route = findRoute(walker.node, `${walker.id}:desk`);
  }

  private walkerAt(id: Walker['id'], node: string): Walker {
    return { id, node, ...nodeAt(node), route: [], facingLeft: false };
  }
}
