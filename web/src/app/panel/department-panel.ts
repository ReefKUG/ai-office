import { Component, computed, inject, input } from '@angular/core';
import { type DepartmentId, profileOf, statusText, toneOf, usd } from '../core/models';
import { OfficeStore } from '../core/office-store';
import { placeOf } from '../floor/floor-sim';

@Component({
  selector: 'app-department-panel',
  template: `
    @let who = profile();
    <div class="stack">
      <div>
        <h2 class="panel-title" [style.border-color]="who.color">{{ who.name }}</h2>
        <p>{{ who.job }}</p>
      </div>

      @if (!info()?.active) {
        <p class="closed">{{ who.closed }}</p>
      }
      <dl class="facts">
        @if (info()?.model; as model) {
          <dt>{{ info()?.active ? 'Model' : 'Planned model' }}</dt><dd class="num">{{ model }}</dd>
          <dt>Provider</dt><dd>{{ info()?.provider }}</dd>
        }
        @if (info()?.pricePerMillionTokens; as price) {
          <dt>Per 1M tokens in / out</dt><dd class="num">\${{ price.input }} / \${{ price.output }}</dd>
        }
        @if (usage(); as u) {
          <dt>Calls so far</dt><dd class="num">{{ u.calls }}</dd>
          <dt>Average time per call</dt><dd class="num">{{ (u.avgDurationMs / 1000).toFixed(1) }}s</dd>
          <dt>Spent here</dt><dd class="num">{{ usd(u.costUsd) }}</dd>
        }
      </dl>

      @if (info()?.active) {
        <section>
          <h3>On the desk</h3>
          @for (task of desk(); track task.id) {
            <button type="button" [attr.data-tone]="toneOf(task)" (click)="store.select({ kind: 'task', id: task.id })">
              <b dir="auto">{{ task.title }}</b><span>{{ statusText(task) }}</span>
            </button>
          } @empty {
            <p class="dim">Nothing right now.</p>
          }
        </section>
      }
    </div>
  `,
  styles: `
    .panel-title { border-bottom: 4px solid; padding-bottom: 4px; margin-bottom: 10px; }
    .closed { background: var(--raised); border-radius: 6px; padding: 12px 14px 10px; }
    h3 { font-size: 15px; margin-bottom: 6px; }
    button { display: grid; width: 100%; text-align: left; background: none; border: 0; border-top: 1px solid var(--line); padding: 10px 6px 8px 0; cursor: pointer; }
    button:hover { background: var(--raised); }
    button span { font-size: 13px; color: var(--tone); }
  `,
})
export class DepartmentPanel {
  readonly id = input.required<DepartmentId>();
  protected readonly store = inject(OfficeStore);
  protected readonly usd = usd;
  protected readonly toneOf = toneOf;
  protected readonly statusText = statusText;

  protected readonly profile = computed(() => profileOf(this.id())!);
  protected readonly info = computed(() => this.store.departments().find((d) => d.department === this.id()));
  // /stats has a row per model. Show the one this department uses now.
  protected readonly usage = computed(() =>
    this.store.stats()?.departments.find((d) => d.department === this.id() && d.model === this.info()?.model),
  );
  protected readonly desk = computed(() => this.store.tasks().filter((t) => placeOf(t) === this.id()));
}
