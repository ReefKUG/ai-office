import { Component, computed, inject } from '@angular/core';
import { isFinished, needsAnswer, statusText, type TaskSummary, toneOf, usd } from '../core/models';
import { OfficeStore } from '../core/office-store';

@Component({
  selector: 'app-task-board',
  template: `
    <div class="stack">
      <button class="button main" type="button" (click)="store.select({ kind: 'brief' })">Hand in a brief</button>
      @for (group of groups(); track group.title) {
        <section>
          <h2>{{ group.title }}</h2>
          <ul>
            @for (task of group.tasks; track task.id) {
              <li>
                <button type="button" [attr.data-tone]="toneOf(task)" (click)="store.select({ kind: 'task', id: task.id })">
                  <span class="title" dir="auto">{{ task.title }}</span>
                  <span class="num">{{ usd(task.totalCostUsd) }}</span>
                  <span class="status">{{ statusText(task) }}</span>
                </button>
              </li>
            }
          </ul>
        </section>
      } @empty {
        <p class="dim">
          @if (store.connection() === 'online') {
            The office is quiet. Hand in a brief and watch it travel from room to room.
          } @else {
            Waiting for the office to open.
          }
        </p>
      }
      <p class="dim hint">Click a room to walk in, or a folder to read it.</p>
    </div>
  `,
  styles: `
    h2 { font-size: 15px; margin-bottom: 6px; }
    li button {
      display: grid; grid-template-columns: 1fr auto; gap: 0 12px; width: 100%; text-align: left;
      background: none; border: 0; border-top: 1px solid var(--line); padding: 10px 6px 8px 12px; cursor: pointer;
      box-shadow: inset 3px 0 0 -0px var(--tone);
    }
    li button:hover { background: var(--raised); }
    .title { font-weight: 600; overflow-wrap: anywhere; }
    .num { font-size: 13px; color: var(--dim); }
    .status { grid-column: 1 / -1; font-size: 13px; color: var(--tone); }
    .hint { font-size: 13px; }
  `,
})
export class TaskBoard {
  protected readonly store = inject(OfficeStore);
  protected readonly toneOf = toneOf;
  protected readonly statusText = statusText;
  protected readonly usd = usd;

  protected readonly groups = computed(() => {
    const tasks = this.store.tasks();
    const pick = (test: (t: TaskSummary) => boolean) => tasks.filter(test);
    return [
      { title: 'Needs you', tasks: pick((t) => !!t.error || needsAnswer(t)) },
      { title: 'On the floor', tasks: pick((t) => !t.error && !needsAnswer(t) && !isFinished(t)) },
      { title: 'In the archive', tasks: pick((t) => !t.error && isFinished(t)) },
    ].filter((group) => group.tasks.length > 0);
  });
}
