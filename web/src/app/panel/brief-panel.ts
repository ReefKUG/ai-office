import { Component, inject, signal } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { SAMPLE_BRIEFS } from '../core/demo-office-api';
import { BUDGET_CAP_USD } from '../core/models';
import type { Brief } from '../core/office-api';
import { OfficeStore } from '../core/office-store';

const text = (value = '') =>
  new FormControl(value, { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/)] });

@Component({
  selector: 'app-brief-panel',
  imports: [ReactiveFormsModule],
  template: `
    <form class="stack" [formGroup]="form" (ngSubmit)="submit()">
      <div>
        <h2 class="panel-title">Hand in a brief</h2>
        <p class="dim">Reception takes it straight to Build.</p>
      </div>
      <label>What should they build?
        <input formControlName="title" maxlength="120" />
      </label>
      <label>Describe it
        <textarea formControlName="description" rows="4"></textarea>
      </label>
      <fieldset formArrayName="acceptanceCriteria">
        <legend>Review will check that it</legend>
        @for (item of criteria.controls; track item; let i = $index) {
          <div class="row">
            <input [formControlName]="i" [attr.aria-label]="'Criterion ' + (i + 1)" />
            @if (criteria.length > 1) {
              <button class="remove" type="button" (click)="criteria.removeAt(i)" [attr.aria-label]="'Remove criterion ' + (i + 1)">Remove</button>
            }
          </div>
        }
        <button class="button" type="button" (click)="addCriterion()">Add another</button>
      </fieldset>
      @if (error()) {
        <p class="alert" role="alert">{{ error() }}</p>
      }
      <div class="actions">
        <button class="button main" type="submit" [disabled]="sending()">Hand it in</button>
        <button class="button" type="button" (click)="useSample()">Fill in a sample</button>
      </div>
      <p class="dim small">
        @if (store.demo) {
          This is the demo office: nothing is sent and nothing costs money.
        } @else {
          This runs real models on your API keys. Work on a task stops at about \${{ cap }}.
        }
      </p>
    </form>
  `,
  styles: `
    label, legend { font-weight: 600; }
    label { display: grid; gap: 5px; }
    input, textarea { width: 100%; background: var(--night); border: 1px solid var(--line-strong); border-radius: 6px; padding: 9px 11px 7px; font-weight: 400; }
    textarea { resize: vertical; }
    fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 8px; justify-items: start; min-width: 0; }
    legend { padding: 0; margin-bottom: 5px; }
    .row { display: flex; gap: 8px; width: 100%; }
    .remove { background: none; border: 0; color: var(--dim); cursor: pointer; text-decoration: underline; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .small { font-size: 13px; }
  `,
})
export class BriefPanel {
  protected readonly store = inject(OfficeStore);
  protected readonly cap = BUDGET_CAP_USD;
  protected readonly sending = signal(false);
  protected readonly error = signal('');
  protected readonly criteria = new FormArray([text()]);
  protected readonly form = new FormGroup({
    title: text(),
    description: text(),
    acceptanceCriteria: this.criteria,
  });
  private sample = 0;

  protected addCriterion() {
    this.criteria.push(text());
  }

  protected useSample() {
    const brief = SAMPLE_BRIEFS[this.sample++ % SAMPLE_BRIEFS.length];
    this.criteria.clear();
    brief.acceptanceCriteria.forEach((c) => this.criteria.push(text(c)));
    this.form.patchValue({ title: brief.title, description: brief.description });
    this.error.set('');
  }

  protected submit() {
    if (this.sending()) return;
    if (this.form.invalid) {
      this.error.set('Fill in the title, the description and every criterion first.');
      return;
    }
    const value = this.form.getRawValue();
    const brief: Brief = {
      title: value.title.trim(),
      description: value.description.trim(),
      acceptanceCriteria: value.acceptanceCriteria.map((c) => c.trim()),
    };
    this.sending.set(true);
    this.error.set('');
    this.store.create(brief).subscribe({
      next: (task) => this.store.select({ kind: 'task', id: task.id }),
      error: () => {
        this.sending.set(false);
        this.error.set("The brief didn't go through. Check that the API is running, then hand it in again.");
      },
    });
  }
}
