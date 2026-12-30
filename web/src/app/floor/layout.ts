import { DEPARTMENTS, type DepartmentId } from '../core/models';
import { box, type Face, type Point, polygon } from './iso';

// The floor plan. Upper row: Research, Product, Architecture. Lower row: Build, Review, Delivery.
// A corridor runs between them, from the reception on the left to the archive on the right.

export type PlaceId = DepartmentId | 'reception' | 'archive';

export const FLOOR = { width: 22, depth: 12 };
const CORRIDOR_Y = 6;
export const DESK_HEIGHT = 20;

export interface Room {
  id: DepartmentId;
  name: string;
  color: string;
  x: number;
  y: number;
  upper: boolean;
  floor: string;
  label: string; // svg transform that paints the name on the floor
  glow: Point;
}

const ROOM_SIZE = 5;

export const ROOMS: Room[] = DEPARTMENTS.map((d, i) => {
  const upper = i < 3;
  const x = 4 + (i % 3) * ROOM_SIZE;
  const y = upper ? 0 : 7;
  return {
    id: d.id,
    name: d.name,
    color: d.color,
    x,
    y,
    upper,
    floor: polygon([x, y], [x + 5, y], [x + 5, y + 5], [x, y + 5]),
    label: floorText(x + (upper ? 0.35 : 1.5), y + 4.7),
    glow: { x: x + 2.4, y: y + (upper ? 2 : 3) },
  };
});

// Lays text flat on the floor, reading along the x axis.
export function floorText(x: number, y: number): string {
  return `matrix(0.894 0.447 -0.894 0.447 ${(x - y) * 32} ${(x + y) * 16})`;
}

// ---- Walking: a tree of points. People only walk along its edges, so never through a wall or desk.

const NODES = new Map<string, Point>();
const EDGES = new Map<string, string[]>();

const connect = (a: string, b: string) => {
  EDGES.set(a, [...(EDGES.get(a) ?? []), b]);
  EDGES.set(b, [...(EDGES.get(b) ?? []), a]);
};

const chain = (...points: [id: string, x: number, y: number][]) => {
  points.forEach(([id, x, y], i) => {
    if (!NODES.has(id)) NODES.set(id, { x, y });
    if (i > 0) connect(points[i - 1][0], id);
  });
};

// Every place has 3 spots: `desk` (who works there), `visit` (drops documents), `boss` (you).
chain(['hall:0', 3.2, CORRIDOR_Y], ['hall:1', 6.5, CORRIDOR_Y], ['hall:2', 11.5, CORRIDOR_Y], ['hall:3', 16.5, CORRIDOR_Y], ['hall:4', 19.6, CORRIDOR_Y]);
chain(['hall:0', 0, 0], ['reception:side', 3.2, 8.4], ['reception:back', 0.8, 8.4], ['reception:desk', 0.8, 6]);
chain(['hall:0', 0, 0], ['reception:visit', 2.95, 5.4]);
chain(['reception:side', 0, 0], ['reception:boss', 3.3, 9]);
chain(['hall:4', 0, 0], ['archive:visit', 20.1, 6]);
chain(['hall:4', 0, 0], ['archive:boss', 19.7, 7.6]);

ROOMS.forEach(({ id, x, y, upper }, i) => {
  const hall = `hall:${(i % 3) + 1}`;
  if (upper) {
    chain([hall, 0, 0], [`${id}:door`, x + 2.5, y + 4.4], [`${id}:visit`, x + 2.5, y + 3.1], [`${id}:side`, x + 4, y + 3.1], [`${id}:back`, x + 4, y + 0.9], [`${id}:desk`, x + 2.3, y + 0.9]);
    chain([`${id}:door`, 0, 0], [`${id}:boss`, x + 1.2, y + 3.8]);
  } else {
    chain([hall, 0, 0], [`${id}:door`, x + 2.5, y + 0.9], [`${id}:side`, x + 3.9, y + 0.9], [`${id}:visit`, x + 3.9, y + 2.7]);
    chain([`${id}:door`, 0, 0], [`${id}:desk`, x + 2.3, y + 2.1]);
    chain([`${id}:door`, 0, 0], [`${id}:boss`, x + 1, y + 1.1]);
  }
});

export const nodeAt = (id: string): Point => {
  const node = NODES.get(id);
  if (!node) throw new Error(`Unknown floor point "${id}"`);
  return node;
};

// The points to walk through, without the starting one.
export const findRoute = (from: string, to: string): string[] => {
  const cameFrom = new Map<string, string>([[from, from]]);
  const queue = [from];
  for (let at = queue.shift(); at !== undefined && at !== to; at = queue.shift()) {
    for (const next of EDGES.get(at) ?? []) {
      if (cameFrom.has(next)) continue;
      cameFrom.set(next, at);
      queue.push(next);
    }
  }
  if (!cameFrom.has(to)) throw new Error(`No way from "${from}" to "${to}"`);
  const route: string[] = [];
  for (let at = to; at !== from; at = cameFrom.get(at)!) route.unshift(at);
  return route;
};

// ---- Where documents lie. `z` is pixels above the floor.

export const trayOf = (place: PlaceId, index: number): Point & { z: number } => {
  if (place === 'archive') {
    // Along the shelf first, then a second layer, so recent folders stay easy to click.
    return { x: 21.25, y: 0.9 + (index % 10) * 0.97, z: 24 + Math.floor(index / 10) * 4 };
  }
  const lift = DESK_HEIGHT + Math.min(index, 9) * 4;
  if (place === 'reception') return { x: 2.0, y: 5.4, z: lift };
  const room = ROOMS.find((r) => r.id === place)!;
  return { x: room.x + 3.05, y: room.y + (room.upper ? 1.95 : 3.35), z: lift };
};

// ---- Furniture. `depth` decides what is drawn in front of what: larger is closer to the viewer.

export interface Furniture {
  id: string;
  room?: DepartmentId;
  depth: number;
  faces: Face[];
  when: 'always' | 'staffed' | 'vacant';
}

const WOOD = '#a9825f';
const STEEL = '#73879a';
const PALE = '#c9d2d8';

const things: Furniture[] = [];

const put = (id: string, at: Point, faces: Face[], extra: Partial<Furniture> = {}) =>
  things.push({ id, depth: at.x + at.y, faces, when: 'always', ...extra });

const desk = (x: number, y: number, w: number, d: number, color = WOOD): Face[] => [
  ...box(x + 0.05, y + 0.08, 0, 0.12, d - 0.16, DESK_HEIGHT - 4, STEEL),
  ...box(x + w - 0.17, y + 0.08, 0, 0.12, d - 0.16, DESK_HEIGHT - 4, STEEL),
  ...box(x, y, DESK_HEIGHT - 4, w, d, 4, color),
];

const monitor = (x: number, y: number): Face[] => [
  ...box(x + 0.25, y, DESK_HEIGHT, 0.2, 0.12, 5, '#3a4856'),
  ...box(x, y, DESK_HEIGHT + 4, 0.75, 0.07, 17, '#45566a'),
];

const plant = (x: number, y: number): Face[] => [
  ...box(x, y, 0, 0.42, 0.42, 9, '#b8674c'),
  ...box(x - 0.06, y - 0.06, 9, 0.54, 0.54, 9, '#4d8a5f'),
  ...box(x + 0.04, y + 0.04, 18, 0.34, 0.34, 8, '#62a374'),
];

const shelf = (x: number, y: number, w: number, books: string[]): Face[] => [
  ...box(x, y, 0, w, 0.45, 46, WOOD),
  ...[6, 26].flatMap((z) =>
    books.flatMap((color, i) =>
      box(x + 0.12 + i * ((w - 0.2) / books.length), y + 0.45, z, (w - 0.2) / books.length - 0.05, 0.02, 12 + ((i * 5 + z) % 4), color),
    ),
  ),
];

for (const room of ROOMS) {
  const { id, x, y, upper } = room;
  const dy = y + (upper ? 1.5 : 2.9);
  const at = { x: x + 2.4, y: dy + 0.45 };
  const staffed = { room: id, when: 'staffed' as const };

  put(`${id}-desk`, at, [...desk(x + 1.2, dy, 2.3, 0.9), ...monitor(x + 1.55, dy + 0.3)], staffed);
  put(`${id}-sheet`, at, box(x + 1.2, dy, 0, 2.3, 0.9, 27, '#8c9aa5'), { room: id, when: 'vacant' });
}

// One thing per room that says whose room it is.
const roomAt = (id: DepartmentId) => ROOMS.find((r) => r.id === id)!;
{
  const { x, y } = roomAt('research');
  put('books', { x: x + 1.2, y: y + 0.3 }, shelf(x + 0.25, y + 0.1, 1.9, ['#d9705a', '#e6b35c', '#6fa8c9', '#8fb573', '#b98cc7', '#d9705a']), { room: 'research' });
}
{
  const { x, y } = roomAt('product');
  const notes = ['#f2cf6b', '#ef9d8b', '#9fd0c4', '#f2cf6b', '#b7b3ee', '#ef9d8b'];
  put('notes', { x: x + 1, y: y + 0.1 }, [
    ...box(x + 0.4, y + 0.06, 22, 2.2, 0.06, 34, PALE),
    ...notes.flatMap((c, i) => box(x + 0.6 + (i % 3) * 0.65, y + 0.13, 41 - Math.floor(i / 3) * 14, 0.42, 0.01, 10, c)),
  ], { room: 'product' });
}
{
  const { x, y } = roomAt('architecture');
  put('model', { x: x + 0.8, y: y + 3.1 }, [
    ...desk(x + 0.3, y + 2.6, 1.1, 1.1, PALE),
    ...box(x + 0.45, y + 2.75, DESK_HEIGHT, 0.4, 0.4, 20, '#e8edf0'),
    ...box(x + 0.9, y + 2.8, DESK_HEIGHT, 0.32, 0.3, 11, '#9fd0c4'),
    ...box(x + 0.5, y + 3.25, DESK_HEIGHT, 0.7, 0.28, 7, '#e8edf0'),
  ], { room: 'architecture' });
}
{
  const { x, y } = roomAt('build');
  put('servers', { x: x + 0.5, y: y + 4.2 }, [
    ...box(x + 0.2, y + 3.75, 0, 0.75, 0.75, 46, '#465768'),
    ...[8, 16, 24, 32].flatMap((z, i) => box(x + 0.3, y + 4.5, z, 0.32, 0.01, 3, i % 2 ? '#7fd6a4' : '#ffce7a')),
  ], { room: 'build' });
  put('second-screen', { x: x + 1.6, y: y + 3.36 }, box(x + 1.28, y + 3.25, DESK_HEIGHT, 0.5, 0.06, 13, '#45566a'), { room: 'build', when: 'staffed' });
}
{
  const { x, y } = roomAt('review');
  put('test-bench', { x: x + 0.75, y: y + 3.6 }, [
    ...desk(x + 0.25, y + 3, 0.8, 1.6, PALE),
    ...box(x + 0.4, y + 3.15, DESK_HEIGHT, 0.45, 0.45, 9, '#7fd6a4'),
    ...box(x + 0.4, y + 3.7, DESK_HEIGHT, 0.45, 0.45, 9, '#7fd6a4'),
    ...box(x + 0.4, y + 4.2, DESK_HEIGHT, 0.45, 0.3, 9, '#e8796a'),
  ], { room: 'review' });
}
{
  const { x, y } = roomAt('delivery');
  put('parcels', { x: x + 0.75, y: y + 3.8 }, [
    ...box(x + 0.2, y + 3.2, 0, 0.9, 0.9, 20, '#c79a68'),
    ...box(x + 0.3, y + 3.35, 20, 0.6, 0.6, 14, '#d8ae7d'),
    ...box(x + 0.35, y + 4.15, 0, 0.6, 0.5, 12, '#d8ae7d'),
  ], { room: 'delivery' });
}

put('front-desk', { x: 2, y: 6 }, box(1.55, 4.6, 0, 0.9, 2.8, DESK_HEIGHT, WOOD));
put('sofa', { x: 1.6, y: 10.2 }, [...box(0.4, 9.5, 0, 2.3, 0.3, 24, '#4f7d8c'), ...box(0.4, 9.8, 0, 2.3, 0.8, 12, '#5f93a3')]);
put('plant-1', { x: 0.6, y: 0.6 }, plant(0.4, 0.4));
put('plant-2', { x: 3.4, y: 0.6 }, plant(3.2, 0.4));
put('plant-3', { x: 0.7, y: 3 }, plant(0.4, 3));
put('archive-shelf', { x: 20.9, y: 0.4 }, box(20.8, 0.4, 0, 0.9, 9.8, 24, WOOD), { depth: 21.6 });

// Low glass partitions, cut into tiles so people sort correctly in front of and behind them.
export interface Wall {
  id: string;
  depth: number;
  faces: Face[];
}

export const WALLS: Wall[] = [];
const GLASS = '#8fb0c4';
for (const y of [5, 7]) {
  for (let x = 4; x < 19; x++) {
    if ((x - 4) % ROOM_SIZE === 2) continue; // the door
    WALLS.push({ id: `wall-${x}-${y}`, depth: x + 0.5 + y, faces: box(x, y - 0.05, 0, 1, 0.1, 18, GLASS) });
  }
}
for (const x of [4, 9, 14, 19]) {
  for (const y of [0, 1, 2, 3, 4, 7, 8, 9, 10, 11]) {
    WALLS.push({ id: `side-${x}-${y}`, depth: x + y + 0.5, faces: box(x - 0.05, y, 0, 0.1, 1, 18, GLASS) });
  }
}

export const FURNITURE: readonly Furniture[] = things;
