/** Marks the frame a document is printed from, so the next print can replace it. */
export const PRINT_FRAME_ATTRIBUTE = 'data-vx-print-frame';

/**
 * The sandbox the printed document is laid out in. `allow-same-origin` lets this page reach the
 * frame to start the print, and `allow-modals` allows the print dialog. There is no
 * `allow-scripts`, so nothing the document carries can run.
 */
export const PRINT_FRAME_SANDBOX = 'allow-same-origin allow-modals';

/**
 * Print a document the API rendered, such as an invoice's fiscal representation, without opening
 * it as a page of this application.
 *
 * The document is laid out in a hidden, sandboxed frame and printed from there. It used to open
 * in a window of its own from an object URL. That window was a page of this application's origin
 * with a reference back to it, and only the template's escaping kept it inert. It also opened
 * once the document had arrived, after the click, which pop-up blockers refused. A frame needs no
 * new window.
 *
 * Only one frame exists at a time; printing again replaces it. The frame is not removed after
 * printing, because a browser may still be laying it out for the dialog when `print()` returns. A
 * hidden frame of no size costs nothing.
 *
 * Resolves once the print dialog has been asked for.
 */
export function printDocument(html: string, view: Window = window): Promise<void> {
  const document = view.document;
  document.querySelectorAll(`iframe[${PRINT_FRAME_ATTRIBUTE}]`).forEach((frame) => frame.remove());

  const frame = document.createElement('iframe');
  frame.setAttribute(PRINT_FRAME_ATTRIBUTE, '');
  frame.setAttribute('sandbox', PRINT_FRAME_SANDBOX);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Laid out, because some browsers do not print a frame with `display: none`, but not seen.
  frame.style.cssText = 'position:fixed;inset:auto 0 0 auto;width:0;height:0;border:0;visibility:hidden;';

  return new Promise<void>((resolve, reject) => {
    frame.addEventListener(
      'load',
      () => {
        const printable = frame.contentWindow;
        if (!printable) {
          reject(new Error('The print frame has no window.'));
          return;
        }
        try {
          printable.focus();
          printable.print();
          resolve();
        } catch (error) {
          reject(error);
        }
      },
      { once: true },
    );
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
