import { Component, computed, ElementRef, inject, input, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { Preview } from '../core/office-api';

// Runs the finished app. A model wrote it, so the frame is sandboxed: it can run its own scripts,
// but has no access to this page, its storage or the API.
@Component({
  selector: 'app-viewer',
  template: `
    <button class="button main" type="button" (click)="show()">{{ label() }}</button>
    <dialog #dialog [attr.aria-label]="name()" (close)="open = false">
      <div class="bar">
        <b dir="auto">{{ name() }}</b>
        @if (url(); as url) {
          <a [href]="url" target="_blank" rel="noopener">Open in a new tab</a>
        }
        <button class="button" type="button" (click)="dialog.close()">Back to the office</button>
      </div>
      @if (open) {
        @if (url()) {
          <iframe sandbox="allow-scripts allow-forms" [title]="name()" [src]="safeUrl()"></iframe>
        } @else {
          <iframe sandbox="allow-scripts allow-forms" [title]="name()" [srcdoc]="safeHtml()"></iframe>
        }
      }
    </dialog>
  `,
  styles: `
    .button.main { width: 100%; }
    dialog { width: min(1160px, 94vw); height: 92dvh; max-width: none; max-height: none; padding: 0; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--panel); color: var(--ink); overflow: hidden; }
    dialog[open] { display: grid; grid-template-rows: auto 1fr; }
    dialog::backdrop { background: rgb(12 18 25 / 0.8); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; padding: 10px 14px; border-bottom: 1px solid var(--line); }
    .bar b { margin-right: auto; font-size: 17px; }
    iframe { width: 100%; height: 100%; border: 0; background: #fff; }
  `,
})
export class AppViewer {
  private readonly sanitizer = inject(DomSanitizer);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly preview = input.required<Preview>();
  readonly name = input.required<string>();
  readonly label = input.required<string>();
  protected open = false;

  protected readonly url = computed(() => {
    const preview = this.preview();
    return 'url' in preview ? preview.url : null;
  });
  // Safe to trust because of the sandbox on the iframe, not because of the content.
  protected readonly safeUrl = computed(() => this.sanitizer.bypassSecurityTrustResourceUrl(this.url() ?? 'about:blank'));
  protected readonly safeHtml = computed(() => {
    const preview = this.preview();
    return this.sanitizer.bypassSecurityTrustHtml('html' in preview ? preview.html : '');
  });

  protected show() {
    this.open = true;
    this.dialog().nativeElement.showModal();
  }
}
