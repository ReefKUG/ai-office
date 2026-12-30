// Isometric drawing helpers. The floor is measured in tiles: x runs down-right, y runs down-left.

export const HALF_W = 32;
export const HALF_H = 16;

export interface Point {
  x: number;
  y: number;
}

export interface Face {
  points: string;
  fill: string;
}

export const project = (x: number, y: number, z = 0): Point => ({
  x: (x - y) * HALF_W,
  y: (x + y) * HALF_H - z,
});

export const polygon = (...corners: [x: number, y: number, z?: number][]): string =>
  corners
    .map(([x, y, z]) => {
      const p = project(x, y, z);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

// Mixes a hex color with black (amount < 0) or white (amount > 0).
export const shade = (hex: string, amount: number): string => {
  const target = amount < 0 ? 0 : 255;
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16);
    return Math.round(value + (target - value) * Math.abs(amount))
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
};

// A box standing on the floor at (x, y), z pixels up: the three faces the viewer can see.
export const box = (
  x: number, y: number, z: number,
  w: number, d: number, h: number,
  color: string,
): Face[] => [
  {
    points: polygon([x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]),
    fill: shade(color, -0.18),
  },
  {
    points: polygon([x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]),
    fill: shade(color, -0.36),
  },
  {
    points: polygon([x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]),
    fill: color,
  },
];
