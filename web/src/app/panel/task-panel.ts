import { Component, computed, inject, signal } from '@angular/core';
import { BUDGET_CAP_USD, type LlmCallInfo, statusText, toneOf, usd } from '../core/models';
import { OfficeStore } from '../core/office-store';

@Component({
  selector: 'app-task-panel',
  template: `
    @if (store.details(); as d) {
      <div class="stack" [attr.data-tone]="toneOf(d.task)">
        <div>
          <h2 class="panel-title">{{ d.task.title }}</h2>
          <p class="status">{{ statusText(d.task) }}</p>
        </div>

        @if (d.task.error) {
          <div class="alert stack">
            <p>{{ d.task.error }}</p>
            <button class="button" type="button" [disabled]="retrying()" (click)="retry(d.task.id)">Try that step again</button>
          </div>
        }
        @if (d.task.prUrl) {
          <a [href]="d.task.prUrl" target="_blank" rel="noopener">Open the pull request</a>
        }

        <div>
          <p class="budget"><span>Budget used</span><span class="num">{{ usd(d.task.totalCostUsd) }} of \${{ cap }}</span></p>
          <div class="meter"><div [style.width.%]="percent()"></div></div>
        </div>

        <section>
          <h3>The brief</h3>
          <p>{{ d.spec.description }}</p>
          <ul class="criteria">
            @for (c of d.spec.acceptanceCriteria; track $index) { <li>{{ c }}</li> }
          </ul>
        </section>

        <section>
          <h3>What happened</h3>
          <ol class="history">
            @for (step of history(); track step.id) {
              <li [attr.data-tone]="step.tone">
                <p class="step"><b>{{ step.title }}</b>
                  @if (step.call; as call) {
                    <span class="num dim">{{ usd(call.costUsd) }}, {{ (call.durationMs / 1000).toFixed(1) }}s</span>
                  }
                </p>
                @if (step.text) { <p class="feedback">{{ step.text }}</p> }
                @for (file of step.files; track file.name) {
                  <details><summary>{{ file.name }}</summary><pre tabindex="0">{{ file.body }}</pre></details>
                }
              </li>
            } @empty {
              <li class="dim">Build is on its first draft.</li>
            }
          </ol>
        </section>
      </div>
    } @else {
      <p class="dim">Opening the folder.</p>
    }
  `,
  styles: `
    h3 { font-size: 15px; margin-bottom: 6px; }
    .status { color: var(--tone); font-weight: 600; }
    .alert button { justify-self: start; }
    .alert.stack { gap: 10px; }
    .budget, .step { display: flex; justify-content: space-between; gap: 12px; }
    .meter { height: 6px; border-radius: 3px; background: var(--night); overflow: hidden; margin-top: 4px; }
    .meter div { height: 100%; min-width: 3px; background: var(--lamp); }
    .criteria { list-style: disc; padding-left: 20px; margin-top: 6px; color: var(--dim); }
    .history li { border-top: 1px solid var(--line); padding: 10px 0 8px; }
    .history b { color: var(--tone); }
    .step .num { font-size: 13px; white-space: nowrap; }
    .feedback { white-space: pre-line; overflow-wrap: anywhere; }
    summary { cursor: pointer; color: var(--dim); margin-top: 4px; }
    summary:hover { color: var(--ink); }
    pre { margin: 6px 0 4px; padding: 12px; background: var(--night); border-radius: 6px; font: 12.5px/1.5 var(--mono); overflow: auto; max-height: 360px; }
  `,
})
export class TaskPanel {
  protected readonly store = inject(OfficeStore);
  protected readonly cap = BUDGET_CAP_USD;
  protected readonly usd = usd;
  protected readonly toneOf = toneOf;
  protected readonly statusText = statusText;
  protected readonly retrying = signal(false);

  protected readonly percent = computed(() =>
    Math.min(100, ((this.store.details()?.task.totalCostUsd ?? 0) / BUDGET_CAP_USD) * 100),
  );

  // Each revision, followed by the review of that revision.
  protected readonly history = computed(() => {
    const d = this.store.details();
    if (!d) return [];
    const callFor = (test: (call: LlmCallInfo) => boolean) => d.llmCalls.find(test);
    return d.codes.flatMap((code) => [
      {
        id: code.id,
        title: `Build wrote revision ${code.revision}`,
        tone: 'working',
        text: '',
        call: callFor((c) => c.codeId === code.id),
        files: [{ name: 'Code', body: code.code }],
      },
      ...d.reviews
        .filter((review) => review.codeId === code.id)
        .map((review) => ({
          id: review.id,
          title: review.passed ? 'Review approved it' : 'Review sent it back',
          tone: review.passed ? 'done' : 'failed',
          text: review.feedback,
          call: callFor((c) => c.reviewId === review.id),
          files: [
            ...(review.tests ? [{ name: 'Tests', body: review.tests }] : []),
            ...(review.testOutput ? [{ name: 'Test output', body: review.testOutput }] : []),
          ],
        })),
    ]);
  });

  protected retry(id: string) {
    this.retrying.set(true);
    // The next poll shows the new state, whether the retry worked or not.
    this.store.retry(id).subscribe({
      next: () => this.retrying.set(false),
      error: () => this.retrying.set(false),
    });
  }
}
