import page from '../../demo-product/index.html' with { loader: 'text' };
// @ts-expect-error read as text, not as a module
import logic from '../../demo-product/logic.js' with { loader: 'text' };
// @ts-expect-error read as text, not as a module
import tests from '../../demo-product/logic.test.js' with { loader: 'text' };
import styles from '../../demo-product/styles.css' with { loader: 'text' };
// @ts-expect-error read as text, not as a module
import ui from '../../demo-product/ui.js' with { loader: 'text' };
import type { CodeFile } from './models';

// A real app in the shape the office builds, so the demo has something to open.
export const DEMO_FILES: CodeFile[] = [
  { path: 'index.html', content: page },
  { path: 'styles.css', content: styles },
  { path: 'logic.js', content: logic },
  { path: 'ui.js', content: ui },
];

export const DEMO_TESTS: string = tests;

// The demo has no server to serve the files, so they go into one page.
export const demoPage = (): string => {
  const script = `${logic.replace(/^export /gm, '')}\n${ui.replace(/^import .*$/gm, '')}`;
  return page
    .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${styles}</style>`)
    .replace(/<script type="module"[^>]*>/, () => `<script type="module">${script}`);
};
