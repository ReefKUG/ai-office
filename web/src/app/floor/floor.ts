import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { needsAnswer, statusText, type TaskSummary, type Tone, toneOf } from '../core/models';
import { OfficeStore } from '../core/office-store';
import { FloorSim, type Walker } from './floor-sim';
import { type Face, polygon, project, shade } from './iso';
import { DESK_HEIGHT, FLOOR, floorText, FURNITURE, type PlaceId, type Room, ROOMS, trayOf, WALLS } from './layout';
import { type Look, Person } from './person';

interface Item {
  id: string;
  depth: number;
  faces?: Face[];
  off?: boolean; // the lights are off in this room
  glass?: boolean;
  person?: { walker: Walker; look: Look; transform: string; walking: boolean; typing: boolean; left: boolean; carrying: boolean };
  doc?: { task: TaskSummary; tone: Tone; transform: string };
}

interface Bubble {
  id: string;
  text: string;
  width: number;
  transform: string;
  tone: Tone | 'name';
}

const LOOKS: Record<Walker['id'], Look> = {
  you: { shirt: '#ffce7a', skin: '#d9a27c', hair: '#33261f' },
  reception: { shirt: '#5f93a3', skin: '#f0c7a4', hair: '#8a4b2d', long: true },
  research: { shirt: '#5b8dd6', skin: '#f0c7a4', hair: '#d9b46a' },
  product: { shirt: '#c77dba', skin: '#a9714b', hair: '#231a17', long: true },
  architecture: { shirt: '#4fa79a', skin: '#e4b48f', hair: '#6b7682' },
  build: { shirt: '#e08a4a', skin: '#8d5b3c', hair: '#1f1715' },
  review: { shirt: '#8c86ea', skin: '#f0c7a4', hair: '#4a2c22', long: true },
  delivery: { shirt: '#7fb24f', skin: '#d9a27c', hair: '#a5552f' },
  archive: { shirt: '#73879a', skin: '#d9a27c', hair: '#33261f' },
};

const clip = (text: string, max = 26) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

@Component({
  selector: 'app-floor',
  imports: [Person],
  templateUrl: './floor.html',
  styleUrl: './floor.css',
})
export class Floor {
  protected readonly store = inject(OfficeStore);
  private readonly sim = new FloorSim();
  private readonly frame = signal(0); // bumped on every animation frame while something moves
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private animation = 0;
  private lastTime = 0;

  protected readonly hovered = signal<string | null>(null);
  protected readonly ground = polygon([0, 0], [FLOOR.width, 0], [FLOOR.width, FLOOR.depth], [0, FLOOR.depth]);
  protected readonly slab = [
    polygon([0, FLOOR.depth], [FLOOR.width, FLOOR.depth], [FLOOR.width, FLOOR.depth, -14], [0, FLOOR.depth, -14]),
    polygon([FLOOR.width, 0], [FLOOR.width, FLOOR.depth], [FLOOR.width, FLOOR.depth, -14], [FLOOR.width, 0, -14]),
  ];
  protected readonly backWalls = [
    polygon([0, 0], [FLOOR.width, 0], [FLOOR.width, 0, 64], [0, 0, 64]),
    polygon([0, 0], [0, FLOOR.depth], [0, FLOOR.depth, 64], [0, 0, 64]),
  ];
  protected readonly lobby = polygon([0, 0], [4, 0], [4, 12], [0, 12]);
  protected readonly archive = polygon([19, 0], [22, 0], [22, 12], [19, 12]);
  protected readonly frontDesk = polygon([1.55, 7.4], [2.45, 7.4], [2.45, 7.4, 20], [2.45, 4.6, 20], [1.55, 4.6, 20], [1.55, 7.4, 20]);
  protected readonly lobbyLabel = floorText(0.35, 11.75);
  protected readonly archiveLabel = floorText(19.1, 11.75);
  protected readonly bell = project(2, 6.6, DESK_HEIGHT);

  private readonly tasksById = computed(() => new Map(this.store.tasks().map((t) => [t.id, t])));
  private readonly staffed = computed(
    () => new Set(this.store.departments().filter((d) => d.active).map((d) => d.department)),
  );

  // Tasks being worked on right now: the document lies in the room and nothing is wrong with it.
  private readonly workAt = computed(() => {
    this.frame();
    const work = new Map<PlaceId, TaskSummary[]>();
    for (const doc of this.sim.docs.values()) {
      const task = this.tasksById().get(doc.taskId);
      if (!task || doc.carried || doc.next.length || doc.place === 'archive') continue;
      work.set(doc.place, [...(work.get(doc.place) ?? []), task]);
    }
    return work;
  });

  protected readonly rooms = computed(() =>
    ROOMS.map((room) => {
      const open = this.staffed().has(room.id);
      const tasks = this.workAt().get(room.id) ?? [];
      const working = tasks.some((t) => !t.error);
      const selection = this.store.selection();
      return {
        ...room,
        open,
        working,
        fill: open ? shade(room.color, working ? -0.12 : -0.52) : '#24303c',
        glowAt: project(room.glow.x, room.glow.y),
        selected: selection.kind === 'department' && selection.id === room.id,
        aria: `${room.name}: ${!open ? 'empty' : working ? 'working' : tasks.length ? 'stuck' : 'idle'}`,
      };
    }),
  );

  // Furniture only changes when a department opens or closes, so it isn't rebuilt every frame.
  private readonly fixtures = computed<Item[]>(() => {
    const staffed = this.staffed();
    return [
      ...FURNITURE.filter(
        (f) => f.when === 'always' || (f.when === 'staffed') === (!!f.room && staffed.has(f.room)),
      ).map((f) => ({ id: f.id, depth: f.depth, faces: f.faces, off: !!f.room && !staffed.has(f.room) })),
      ...WALLS.map((w) => ({ ...w, glass: true })),
    ];
  });

  protected readonly items = computed<Item[]>(() => {
    this.frame();
    const items = [...this.fixtures(), ...this.people(), ...this.documents()];
    return items.sort((a, b) => a.depth - b.depth);
  });

  protected readonly bubbles = computed<Bubble[]>(() => {
    this.frame();
    const bubbles: Bubble[] = [];
    const add = (id: string, text: string, x: number, y: number, z: number, tone: Bubble['tone']) => {
      const p = project(x, y, z);
      bubbles.push({ id, text, tone, width: text.length * 6.5 + 18, transform: `translate(${p.x} ${p.y})` });
    };

    for (const walker of this.sim.walkers.values()) {
      if (walker.id === 'you') {
        add('you', 'You', walker.x, walker.y, 60, 'name');
      } else if (walker.carrying) {
        const task = this.tasksById().get(walker.carrying.taskId);
        if (task) add(walker.id, clip(task.title), walker.x, walker.y, 60, 'working');
      } else if (this.sim.isAtDesk(walker.id)) {
        const tasks = this.workAt().get(walker.id) ?? [];
        const stuck = tasks.find((t) => t.error);
        const shown = stuck ?? tasks[0];
        if (!shown) continue;
        const more = tasks.length > 1 ? ` (+${tasks.length - 1})` : '';
        add(walker.id, (needsAnswer(shown) ? `You: ${statusText(shown).toLowerCase()}` : statusText(shown)) + more, walker.x, walker.y, 60, toneOf(shown));
      }
    }

    // The title of the folder you point at, or have open.
    const id = this.hovered() ?? this.store.selectedTaskId();
    const doc = id ? this.sim.docs.get(id) : undefined;
    const task = id ? this.tasksById().get(id) : undefined;
    if (doc && task && !doc.carried) {
      const at = this.spotOf(doc.taskId);
      add('doc', clip(task.title), at.x, at.y, at.z - 32, toneOf(task));
    }
    return bubbles;
  });

  constructor() {
    effect(() => {
      const staffed = this.staffed();
      const tasks = this.store.tasks();
      if (this.store.connection() !== 'online') return;
      untracked(() => {
        ROOMS.filter((r) => staffed.has(r.id)).forEach((r) => this.sim.hire(r.id));
        this.sim.syncTasks(tasks);
        this.run();
      });
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.animation));
  }

  protected visitRoom(room: Room) {
    this.go(room.id);
    this.store.select({ kind: 'department', id: room.id });
  }

  protected visitReception() {
    this.go('reception');
    this.store.select({ kind: 'brief' });
  }

  protected visitArchive() {
    this.go('archive');
    this.store.select({ kind: 'board' });
  }

  protected openTask(task: TaskSummary) {
    this.store.select({ kind: 'task', id: task.id });
  }

  private go(place: PlaceId) {
    this.sim.sendYouTo(place);
    this.run();
  }

  // Animates only while something moves, so an idle office costs no CPU.
  private run() {
    if (this.calm) {
      this.sim.settle();
      this.frame.update((n) => n + 1);
      return;
    }
    if (this.animation) return;
    this.lastTime = performance.now();
    const step = (now: number) => {
      const seconds = Math.max(0, now - this.lastTime) / 1000;
      this.lastTime = now;
      if (seconds > 2) this.sim.settle(); // the tab was in the background
      else this.sim.tick(Math.min(seconds, 0.1));
      this.frame.update((n) => n + 1);
      this.animation = this.sim.busy ? requestAnimationFrame(step) : 0;
    };
    this.animation = requestAnimationFrame(step);
  }

  private people(): Item[] {
    return [...this.sim.walkers.values()].map((walker) => {
      const p = project(walker.x, walker.y);
      const walking = walker.route.length > 0;
      const working =
        walker.id !== 'you' && (this.workAt().get(walker.id) ?? []).some((t) => !t.error && !needsAnswer(t));
      return {
        id: `person-${walker.id}`,
        depth: walker.x + walker.y,
        person: {
          walker,
          look: LOOKS[walker.id],
          transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`,
          walking,
          typing: !walking && working,
          left: walker.facingLeft,
          carrying: !!walker.carrying,
        },
      };
    });
  }

  private documents(): Item[] {
    const items: Item[] = [];
    for (const doc of this.sim.docs.values()) {
      const task = this.tasksById().get(doc.taskId);
      if (!task || doc.carried) continue;
      const { x, y, z, index } = this.spotOf(doc.taskId);
      const p = project(x, y, z);
      items.push({
        id: `doc-${task.id}`,
        depth: (doc.place === 'archive' ? 21.7 + y : x + y + 0.6) + index * 0.001,
        doc: { task, tone: toneOf(task), transform: `translate(${p.x} ${p.y})` },
      });
    }
    return items;
  }

  private spotOf(taskId: string) {
    const place = this.sim.docs.get(taskId)!.place;
    const index = [...this.sim.docs.values()]
      .filter((d) => d.place === place && !d.carried)
      .findIndex((d) => d.taskId === taskId);
    return { ...trayOf(place, index), index };
  }
}
