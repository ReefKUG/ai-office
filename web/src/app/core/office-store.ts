import { computed, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, EMPTY, exhaustMap, forkJoin, of, switchMap, tap, timer } from 'rxjs';
import type { DepartmentId, DepartmentInfo, OfficeStats, TaskDetails, TaskSummary } from './models';
import { type Brief, OfficeApi } from './office-api';

// What the side panel shows.
export type Selection =
  | { kind: 'board' }
  | { kind: 'brief' }
  | { kind: 'department'; id: DepartmentId }
  | { kind: 'task'; id: string };

const POLL_MS = 1500;

// The one place that talks to the API. Components only read its signals and call its methods.
@Injectable({ providedIn: 'root' })
export class OfficeStore {
  private readonly api = inject(OfficeApi);

  readonly demo = this.api.demo;
  readonly tasks = signal<TaskSummary[]>([]);
  readonly departments = signal<DepartmentInfo[]>([]);
  readonly stats = signal<OfficeStats | null>(null);
  readonly details = signal<TaskDetails | null>(null);
  readonly connection = signal<'connecting' | 'online' | 'offline'>('connecting');
  readonly selection = signal<Selection>({ kind: 'board' });

  readonly selectedTaskId = computed(() => {
    const s = this.selection();
    return s.kind === 'task' ? s.id : null;
  });

  constructor() {
    // exhaustMap: if the API is slow, skip a tick instead of piling up requests.
    timer(0, POLL_MS)
      .pipe(
        exhaustMap(() =>
          forkJoin({
            tasks: this.api.tasks(),
            departments: this.api.departments(),
            stats: this.api.stats(),
          }).pipe(
            catchError(() => {
              this.connection.set('offline');
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ tasks, departments, stats }) => {
        this.departments.set(departments);
        this.tasks.set(tasks);
        this.stats.set(stats);
        this.connection.set('online');
      });

    // switchMap: choosing another task drops the previous task's polling.
    toObservable(this.selectedTaskId)
      .pipe(
        tap(() => this.details.set(null)),
        switchMap((id) =>
          id
            ? timer(0, POLL_MS).pipe(
                exhaustMap(() => this.api.details(id).pipe(catchError(() => EMPTY))),
              )
            : of(null),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((details) => this.details.set(details));
  }

  select(selection: Selection) {
    this.selection.set(selection);
  }

  create(brief: Brief) {
    return this.api.create(brief);
  }

  retry(id: string) {
    return this.api.retry(id);
  }

  chooseIdea(id: string, index: number) {
    return this.api.chooseIdea(id, index);
  }

  answerSpec(id: string, changes?: string) {
    return this.api.answerSpec(id, changes);
  }

  preview(id: string) {
    return this.api.preview(id);
  }
}
