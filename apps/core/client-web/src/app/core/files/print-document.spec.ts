import { PRINT_FRAME_ATTRIBUTE, PRINT_FRAME_SANDBOX, printDocument } from './print-document';

const framesNow = () => Array.from(document.querySelectorAll<HTMLIFrameElement>(`iframe[${PRINT_FRAME_ATTRIBUTE}]`));

/**
 * Start a print, and stand in for the browser: once the frame is in the page, its `print` is
 * recorded (jsdom implements none) and its `load` is fired.
 */
function print(html: string, onPrint: () => void = () => undefined) {
  const printing = printDocument(html);
  const [frame] = framesNow().slice(-1);
  const printed = jest.spyOn(frame.contentWindow as Window, 'print').mockImplementation(onPrint);
  frame.dispatchEvent(new Event('load'));
  return { printing, frame, printed };
}

describe('printDocument', () => {
  afterEach(() => framesNow().forEach((frame) => frame.remove()));

  it('lays the document out in a hidden frame where nothing it carries can run, and prints it', async () => {
    const html = '<h1>Factura E310000000001</h1><script>top.ran = true</script>';
    const { printing, frame, printed } = print(html);
    await expect(printing).resolves.toBeUndefined();

    expect(printed).toHaveBeenCalledTimes(1);
    expect(frame.srcdoc).toBe(html);
    // Exactly these permissions: no `allow-scripts`, no `allow-popups`, no `allow-top-navigation`.
    expect(frame.getAttribute('sandbox')).toBe(PRINT_FRAME_SANDBOX);
    expect(PRINT_FRAME_SANDBOX.split(' ').sort()).toEqual(['allow-modals', 'allow-same-origin']);
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.tabIndex).toBe(-1);
    expect(frame.style.visibility).toBe('hidden');
    expect(frame.style.width).toBe('0px');
    expect(frame.style.height).toBe('0px');
  });

  it('keeps one frame: printing again replaces the last', async () => {
    await print('<p>uno</p>').printing;
    await print('<p>dos</p>').printing;
    const frames = framesNow();
    expect(frames).toHaveLength(1);
    expect(frames[0].srcdoc).toBe('<p>dos</p>');
  });

  it('prints once, however many times the frame loads', async () => {
    const { printing, frame, printed } = print('<p>uno</p>');
    await printing;
    frame.dispatchEvent(new Event('load'));
    expect(printed).toHaveBeenCalledTimes(1);
  });

  it('fails when the browser refuses to print', async () => {
    const { printing } = print('<p>uno</p>', () => {
      throw new Error('refused');
    });
    await expect(printing).rejects.toThrow('refused');
  });
});
