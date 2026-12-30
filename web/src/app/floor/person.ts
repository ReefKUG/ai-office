import { Component, input } from '@angular/core';

export interface Look {
  shirt: string;
  skin: string;
  hair: string;
  long?: boolean;
}

// One person, drawn with their feet at (0, 0).
@Component({
  selector: 'svg:g[appPerson]',
  host: { '[class.walking]': 'walking()', '[class.typing]': 'typing()' },
  template: `
    <svg:ellipse rx="11" ry="5" fill="#000" opacity="0.28" />
    <svg:g [attr.transform]="left() ? 'scale(-1 1)' : null">
      <svg:rect class="leg a" x="-5" y="-15" width="4.5" height="15" rx="2" fill="#2b3746" />
      <svg:rect class="leg b" x="0.8" y="-15" width="4.5" height="15" rx="2" fill="#35445a" />
      <svg:g class="torso">
        @if (look().long) {
          <svg:path d="M-7.5 -41 q0 -8 7.5 -8 t7.5 8 v11 h-15z" [attr.fill]="look().hair" />
        }
        <svg:path d="M-8 -14 v-12 q0 -6 6 -6 h4 q6 0 6 6 v12 z" [attr.fill]="look().shirt" />
        <svg:rect class="arm" x="-10" y="-30" width="4" height="14" rx="2" [attr.fill]="look().shirt" />
        <svg:rect class="arm" x="6" y="-30" width="4" height="14" rx="2" [attr.fill]="look().shirt" />
        <svg:circle cy="-40" r="7.2" [attr.fill]="look().skin" />
        <svg:path d="M-7.6 -40 q-0.4 -8.6 7.6 -8.6 t7.6 8.6 q-3 -4.4 -7.6 -4.2 t-7.6 4.2z" [attr.fill]="look().hair" />
        <svg:circle cx="-1.4" cy="-39" r="0.9" fill="#1c2530" />
        <svg:circle cx="3.4" cy="-39" r="0.9" fill="#1c2530" />
        @if (carrying()) {
          <svg:g transform="translate(5 -25)">
            <svg:path d="M-6 -4 h5 l2 2 h7 v10 h-14z" fill="#f4e3b8" stroke="#8d7440" stroke-width="0.8" />
          </svg:g>
        }
      </svg:g>
    </svg:g>
  `,
  styles: `
    .leg { transform-box: fill-box; transform-origin: 50% 0; }
    :host(.walking) .leg { animation: step 0.36s ease-in-out infinite alternate; }
    :host(.walking) .leg.b { animation-direction: alternate-reverse; }
    :host(.walking) .torso { animation: bob 0.18s ease-in-out infinite alternate; }
    :host(.typing) .arm { animation: type 0.16s ease-in-out infinite alternate; }
    :host(.typing) .arm:nth-of-type(2) { animation-direction: alternate-reverse; }
    @keyframes step { from { transform: rotate(-24deg); } to { transform: rotate(24deg); } }
    @keyframes bob { to { transform: translateY(-1.4px); } }
    @keyframes type { to { transform: translateY(-2.4px); } }
    @media (prefers-reduced-motion: reduce) {
      .leg, .torso, .arm { animation: none !important; }
    }
  `,
})
export class Person {
  readonly look = input.required<Look>();
  readonly left = input(false);
  readonly walking = input(false);
  readonly typing = input(false);
  readonly carrying = input(false);
}
