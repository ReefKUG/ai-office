import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { DEMO_GOAL } from '../core/demo-office-api';
import { BUDGET_CAP_USD } from '../core/models';
import { OfficeStore } from '../core/office-store';

@Component({
  selector: 'app-brief-panel',
  imports: [ReactiveFormsModule],
  template: `
    <form class="stack" [formGroup]="form" (ngSubmit)="submit()">
      <h2 class="panel-title">What do you want to have?</h2>
      <label>Say it in your own words, in any language
        <textarea formControlName="goal" rows="6" maxlength="4000" dir="auto" [readOnly]="store.demo"></textarea>
      </label>
      <fieldset>
        <legend>Where should it go first?</legend>
        <label class="choice">
          <input type="radio" formControlName="research" [value]="true" />
          <span><b>Research</b> looks around the web and brings three ideas to choose from</span>
        </label>
        <label class="choice">
          <input type="radio" formControlName="research" [value]="false" />
          <span><b>Product</b> writes the spec right away, because I know what I want</span>
        </label>
      </fieldset>
      @if (error()) {
        <p class="alert" role="alert">{{ error() }}</p>
      }
      <button class="button main" type="submit" [disabled]="sending()">Hand it in</button>
      <p class="dim small">
        @if (store.demo) {
          The demo office always works on this goal. Nothing is sent and nothing costs money.
        } @else {
          You get a small web app that runs in the browser. This uses real models on your API keys, and work
          on a task stops at about \${{ cap }}.
        }
      </p>
    </form>
  `,
  styles: `
    label, legend { font-weight: 600; }
    label { display: grid; gap: 5px; }
    textarea { width: 100%; background: var(--night); border: 1px solid var(--line-strong); border-radius: 6px; padding: 10px 12px 8px; font-weight: 400; resize: vertical; }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: 6px; }
    .choice { grid-template-columns: 20px 1fr; gap: 10px; font-weight: 400; padding: 9px 0; cursor: pointer; }
    .choice input { accent-color: var(--lamp); width: 18px; height: 18px; margin: 2px 0 0; }
    .small { font-size: 13px; }
  `,
})
export class BriefPanel {
  protected readonly store = inject(OfficeStore);
  protected readonly cap = BUDGET_CAP_USD;
  protected readonly sending = signal(false);
  protected readonly error = signal('');
  protected readonly form = new FormGroup({
    goal: new FormControl(this.store.demo ? DEMO_GOAL : '', { nonNullable: true }),
    research: new FormControl(true, { nonNullable: true }),
  });

  protected submit() {
    if (this.sending()) return;
    const { goal, research } = this.form.getRawValue();
    if (!goal.trim()) {
      this.error.set('Write what you want first. One sentence is enough.');
      return;
    }
    this.sending.set(true);
    this.error.set('');
    this.store.create({ goal: goal.trim(), research }).subscribe({
      next: (task) => this.store.select({ kind: 'task', id: task.id }),
      error: () => {
        this.sending.set(false);
        this.error.set("It didn't go through. Check that the API is running, then hand it in again.");
      },
    });
  }
}
