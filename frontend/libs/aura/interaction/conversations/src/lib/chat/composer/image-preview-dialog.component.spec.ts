import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationAttachmentStore } from '../../conversation-attachments';
import { fakeAttachmentStore, imageAttachment, setMockFactory } from './composer-test-fakes';
import { ImagePreviewDialogComponent, type PreviewableImage } from './image-preview-dialog.component';

setMockFactory(vi.fn);

async function flush(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
}

function render(image: PreviewableImage | null) {
  const attachments = fakeAttachmentStore();
  TestBed.configureTestingModule({ providers: [{ provide: ConversationAttachmentStore, useValue: attachments }] });
  const fixture = TestBed.createComponent(ImagePreviewDialogComponent);
  fixture.componentRef.setInput('image', image);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, attachments };
}

describe('ImagePreviewDialogComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('stays closed without an image', () => {
    const { el, attachments } = render(null);
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(attachments.preview).not.toHaveBeenCalled();
  });

  it('loads the image, offers Open full size and revokes the preview on close', async () => {
    const { fixture, el, attachments } = render({ ...imageAttachment('img-1', 'Boiler display.jpg'), width: 3024, height: 8064 });
    expect(el.textContent).toContain('Loading preview…');
    await flush(fixture);
    fixture.detectChanges();
    expect(el.querySelector('h2')?.textContent).toContain('Boiler display.jpg');
    expect(el.textContent).toContain('JPEG · 1.8 MB');
    expect((el.querySelector('img') as HTMLImageElement).getAttribute('src')).toBe('blob:preview-1');
    expect(el.textContent).toContain('Large images are scaled to fit.');
    const full = el.querySelector('a[target="_blank"]') as HTMLAnchorElement;
    expect(full.textContent?.trim()).toBe('Open full size');
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    (Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Close') as HTMLButtonElement).click();
    expect(attachments.revokePreview).toHaveBeenCalledWith('blob:preview-1');
    expect(closed).toHaveBeenCalled();
  });

  it('says the preview failed and tries again', async () => {
    const attachments = fakeAttachmentStore();
    vi.mocked(attachments.preview).mockResolvedValueOnce(null);
    TestBed.configureTestingModule({ providers: [{ provide: ConversationAttachmentStore, useValue: attachments }] });
    const fixture = TestBed.createComponent(ImagePreviewDialogComponent);
    fixture.componentRef.setInput('image', imageAttachment('img-1', 'Boiler display.jpg'));
    fixture.detectChanges();
    await flush(fixture);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain("Couldn't load the preview.");
    (Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    await flush(fixture);
    fixture.detectChanges();
    expect(attachments.preview).toHaveBeenCalledTimes(2);
    expect(el.querySelector('img')).not.toBeNull();
  });

  it('explains a removed image without loading it', () => {
    const { el, attachments } = render(imageAttachment('img-2', 'Old boiler label.jpg', 'unavailable'));
    expect(el.textContent).toContain('This image was removed from your library.');
    expect(attachments.preview).not.toHaveBeenCalled();
  });
});
