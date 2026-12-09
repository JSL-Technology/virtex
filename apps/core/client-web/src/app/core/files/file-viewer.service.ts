import { Injectable, inject } from '@angular/core';
import { NotificationService } from '../services/notification';
import { DownloadedFile, showFile } from './browser-files';

/**
 * Shows a file the person asked to see, through `showFile`. When the browser refuses the tab, the
 * file is saved instead, and the person is told, because saving it is not what they asked for. A
 * file that cannot be shown, such as a spreadsheet, is simply saved, with no message.
 */
@Injectable({ providedIn: 'root' })
export class FileViewer {
  private readonly notifications = inject(NotificationService);

  show(file: DownloadedFile): void {
    if (showFile(file) === 'saved_instead') this.notifications.showInfo('common.file_tab_blocked');
  }
}
