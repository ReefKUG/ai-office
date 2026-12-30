import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
  DepartmentInfo,
  OfficeStats,
  SpecArtifact,
  Task,
  TaskDetails,
  TaskSummary,
} from './models';

export type Brief = Pick<SpecArtifact, 'title' | 'description' | 'acceptanceCriteria'>;

// Everything the dashboard asks the backend for. Two implementations: the real API, and the demo.
export abstract class OfficeApi {
  abstract readonly demo: boolean;
  abstract tasks(): Observable<TaskSummary[]>;
  abstract details(id: string): Observable<TaskDetails>;
  abstract departments(): Observable<DepartmentInfo[]>;
  abstract stats(): Observable<OfficeStats>;
  abstract create(brief: Brief): Observable<Task>;
  abstract retry(id: string): Observable<Task>;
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
}
