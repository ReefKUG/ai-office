import { provideHttpClient } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { DemoOfficeApi } from './core/demo-office-api';
import { HttpOfficeApi, OfficeApi } from './core/office-api';

// The demo office runs in the browser: no API, no worker, no LLM calls, no cost.
// Open it with ?demo, or set data-office="demo" on <html> for a standalone build.
const isDemo =
  new URLSearchParams(location.search).has('demo') ||
  document.documentElement.dataset['office'] === 'demo';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(),
    { provide: OfficeApi, useClass: isDemo ? DemoOfficeApi : HttpOfficeApi },
  ],
};
