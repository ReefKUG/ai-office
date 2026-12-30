import { Component, computed, inject } from '@angular/core';
import { usd } from './core/models';
import { OfficeStore } from './core/office-store';
import { Floor } from './floor/floor';
import { BriefPanel } from './panel/brief-panel';
import { DepartmentPanel } from './panel/department-panel';
import { TaskBoard } from './panel/task-board';
import { TaskPanel } from './panel/task-panel';

@Component({
  selector: 'app-root',
  imports: [Floor, BriefPanel, DepartmentPanel, TaskBoard, TaskPanel],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly store = inject(OfficeStore);

  protected readonly figures = computed(() => {
    const stats = this.store.stats();
    if (!stats) return [];
    const by = stats.tasksByStatus;
    const waiting = (by.CHOOSING_IDEA ?? 0) + (by.APPROVING_SPEC ?? 0);
    const open =
      (by.RESEARCHING ?? 0) + (by.SPECIFYING ?? 0) + (by.DESIGNING ?? 0) +
      (by.BUILDING ?? 0) + (by.REVIEWING ?? 0) + (by.DELIVERING ?? 0) - stats.stuckTasks;
    return [
      { label: 'In progress', value: `${Math.max(0, open)}` },
      ...(waiting ? [{ label: 'Waiting for you', value: `${waiting}`, waits: true }] : []),
      { label: 'Approved', value: `${by.PASSED ?? 0}` },
      ...(stats.stuckTasks ? [{ label: 'Stuck', value: `${stats.stuckTasks}`, alert: true }] : []),
      { label: 'Per approved task', value: stats.avgCostPerPassedTaskUsd === null ? 'none yet' : usd(stats.avgCostPerPassedTaskUsd) },
      { label: 'Spent in total', value: usd(stats.totalCostUsd) },
    ];
  });
}
