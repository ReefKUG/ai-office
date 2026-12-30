import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
  DepartmentInfo,
  OfficeStats,
  Task,
  TaskDetails,
  TaskSummary,
} from './models';

// What you hand in at reception. With research, you first get ideas to choose from.
export interface Brief {
  goal: string;
  research: boolean;
}

// How to show a finished app: the real API serves its files, the demo has it as one page.
export type Preview = { url: string } | { html: string };

// Everything the dashboard asks the backend for. Two implementations: the real API, and the demo.
export abstract class OfficeApi {
  abstract readonly demo: boolean;
  abstract tasks(): Observable<TaskSummary[]>;
  abstract details(id: string): Observable<TaskDetails>;
  abstract departments(): Observable<DepartmentInfo[]>;
  abstract stats(): Observable<OfficeStats>;
  abstract create(brief: Brief): Observable<Task>;
  abstract retry(id: string): Observable<Task>;
  abstract chooseIdea(id: string, index: number): Observable<Task>;
  abstract answerSpec(id: string, changes?: string): Observable<Task>;
  abstract preview(id: string): Preview | null;
}

// /api goes through Angular's dev proxy (proxy.conf.json), so the API needs no CORS.
@Injectable()
export class HttpOfficeApi extends OfficeApi {
  private readonly http = inject(HttpClient);
  readonly demo = false;

  tasks() {
    return this.http.get<TaskSummary[]>('/api/tasks');
  }
  details(id: string) {
    return this.http.get<TaskDetails>(`/api/tasks/${id}/details`);
  }
  departments() {
    return this.http.get<DepartmentInfo[]>('/api/departments');
  }
  stats() {
    return this.http.get<OfficeStats>('/api/stats');
  }
  create(brief: Brief) {
    return this.http.post<Task>('/api/tasks', brief);
  }
  retry(id: string) {
    return this.http.post<Task>(`/api/tasks/${id}/retry`, {});
  }
  chooseIdea(id: string, index: number) {
    return this.http.post<Task>(`/api/tasks/${id}/idea`, { index });
  }
  answerSpec(id: string, changes?: string) {
    return this.http.post<Task>(`/api/tasks/${id}/spec`, changes ? { changes } : {});
  }
  preview(id: string) {
    return { url: `/api/tasks/${id}/app/index.html` };
  }
}
