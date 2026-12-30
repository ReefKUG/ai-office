import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { Observable } from 'rxjs';
import { BUDGET_CAP_USD, type LlmCallInfo, statusText, toneOf, usd } from '../core/models';
import { OfficeStore } from '../core/office-store';
import { AppViewer } from './app-viewer';

interface Step {
  id: string;
  title: string;
  tone: string;
  text?: string;
  call?: LlmCallInfo;
  files: { name: string; body: string }[];
}

@Component({
  selector: 'app-task-panel',
  imports: [AppViewer],
  templateUrl: './task-panel.html',
  styleUrl: './task-panel.css',
})
export class TaskPanel {
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly store = inject(OfficeStore);
  protected readonly cap = BUDGET_CAP_USD;
  protected readonly usd = usd;
  protected readonly toneOf = toneOf;
  protected readonly statusText = statusText;

  // Both start over whenever the task changed. Not keyed on the status: linkedSignal is lazy, so a
  // task that leaves a status and returns to it looks as if it never moved.
  private readonly version = computed(() => this.store.details()?.task.updatedAt);
  protected readonly sending = linkedSignal({ source: this.version, computation: () => false });
  protected readonly changing = linkedSignal({ source: this.version, computation: () => false });
  protected readonly problem = signal('');

  protected readonly percent = computed(() =>
    Math.min(100, ((this.store.details()?.task.totalCostUsd ?? 0) / BUDGET_CAP_USD) * 100),
  );

  // There is something to open as soon as Build has written an app, also when it wasn't approved.
  protected readonly app = computed(() => {
    const d = this.store.details();
    if (!d || d.spec?.kind !== 'app' || !d.codes.length) return null;
    const preview = this.store.preview(d.task.id);
    return preview && { preview, label: d.task.status === 'PASSED' ? 'Open the app' : 'Try the current draft' };
  });

  // Google requires its search suggestions next to grounded results. Shown in a frame without scripts.
  protected readonly searchHtml = computed(() => {
    const html = this.store.details()?.research?.searchHtml;
    return html ? this.sanitizer.bypassSecurityTrustHtml(html) : null;
  });

  protected readonly history = computed<Step[]>(() => {
    const d = this.store.details();
    if (!d) return [];
    const titles: Record<string, string> = {
      research: 'Research brought ideas',
      product: 'Product wrote a spec',
      architecture: 'Architecture planned the app',
    };
    const planning = d.llmCalls
      .filter((call) => titles[call.department])
      .map((call) => ({ id: call.id, title: titles[call.department], tone: 'working', call, files: [] }));

    // Each revision, followed by the review of that revision.
    const building = d.codes.flatMap((code): Step[] => [
      {
        id: code.id,
        title: `Build wrote revision ${code.revision}`,
        tone: 'working',
        call: d.llmCalls.find((c) => c.codeId === code.id),
        files: code.files.map((f) => ({ name: f.path, body: f.content })),
      },
      ...d.reviews
        .filter((review) => review.codeId === code.id)
        .map((review) => ({
          id: review.id,
          title: review.passed ? 'Review approved it' : 'Review sent it back',
          tone: review.passed ? 'done' : 'failed',
          text: review.feedback,
          call: d.llmCalls.find((c) => c.reviewId === review.id),
          files: [
            ...(review.tests ? [{ name: 'Tests', body: review.tests }] : []),
            ...(review.testOutput ? [{ name: 'Test output', body: review.testOutput }] : []),
          ],
        })),
    ]);
    return [...planning, ...building];
  });

  protected retry(id: string) {
    this.send(this.store.retry(id));
  }

  protected chooseIdea(id: string, index: number) {
    this.send(this.store.chooseIdea(id, index));
  }

  protected answerSpec(id: string, changes?: string) {
    if (changes !== undefined && !changes.trim()) {
      this.problem.set('Write what should be different first.');
      return;
    }
    this.send(this.store.answerSpec(id, changes?.trim()));
  }

  // The next poll shows the new state, and re-enables the buttons if the task moved on.
  private send(answer: Observable<unknown>) {
    this.sending.set(true);
    this.problem.set('');
    answer.subscribe({
      error: () => {
        this.sending.set(false);
        this.problem.set("That didn't go through. Try again.");
      },
    });
  }
}
