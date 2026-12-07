import { TestBed } from '@angular/core/testing';
import { NotificationService } from '../services/notification';
import { FileViewer } from './file-viewer.service';

describe('FileViewer', () => {
  const showInfo = jest.fn();
  let open: jest.SpyInstance;
  let click: jest.SpyInstance;

  beforeEach(() => {
    showInfo.mockReset();
    // jsdom has neither object URLs nor tabs; a link click is recorded instead of followed.
    Object.assign(URL, { createObjectURL: jest.fn(() => 'blob:http://localhost/1'), revokeObjectURL: jest.fn() });
    open = jest.spyOn(window, 'open');
    click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: [{ provide: NotificationService, useValue: { showInfo } }] });
  });

  afterEach(() => {
    open.mockRestore();
    click.mockRestore();
  });

  const pdf = { blob: new Blob(['%PDF-1.7'], { type: 'application/pdf' }), fileName: 'factura.pdf' };

  it('shows the file, without a word, when the tab opens', () => {
    open.mockReturnValue({ opener: window } as unknown as Window);
    TestBed.inject(FileViewer).show(pdf);
    expect(open).toHaveBeenCalledWith('blob:http://localhost/1', '_blank');
    expect(click).not.toHaveBeenCalled();
    expect(showInfo).not.toHaveBeenCalled();
  });

  it('says so when the browser refused the tab and the file was saved instead', () => {
    open.mockReturnValue(null);
    TestBed.inject(FileViewer).show(pdf);
    expect(click).toHaveBeenCalledTimes(1);
    expect(showInfo).toHaveBeenCalledWith('common.file_tab_blocked');
  });

  it('saves, without a word, what is never shown', () => {
    TestBed.inject(FileViewer).show({ blob: new Blob(['<p>'], { type: 'text/html' }), fileName: 'factura.pdf' });
    expect(open).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
    expect(showInfo).not.toHaveBeenCalled();
  });
});
