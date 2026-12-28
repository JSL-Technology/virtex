import type { Page } from 'puppeteer';

/**
 * El contraste de un texto contra lo que de verdad se ve detrás de él.
 *
 * axe calcula el fondo leyendo estilos, y se rinde donde hay una capa encima, un degradado, un dibujo o
 * un seudoelemento: contesta «no se puede determinar», que no es una falta y por eso no la ve nadie. Aquí
 * se mira: se quita el texto, se fotografía su caja y se compara el color con el que se escribe con los
 * colores que quedan. Vale para todos los casos sin una excepción por cada uno.
 *
 * La foto se hace sin sombras: la de un menú abierto oscurece lo que queda a su lado mientras está
 * abierto, y el resultado dependía de a cuántos píxeles cayera cada texto.
 */
export interface SeenContrast {
  ratio: number;
  wanted: number;
  colours: string;
}

/** Un color que ocupa menos que esto es un filo o un suavizado, no un fondo. */
const BACKGROUND_SHARE = 0.03;

const MARK = 'data-measuring-contrast';
const WITHOUT_TEXT = `[${MARK}],[${MARK}] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;transition:none!important;animation-play-state:paused!important}
[${MARK}]::placeholder,[${MARK}] ::placeholder{color:transparent!important}
text[${MARK}],[${MARK}] text{fill:transparent!important}
*,*::before,*::after{box-shadow:none!important;transition:none!important}`;

/**
 * `gone` si el elemento se fue de la pantalla mientras se miraba, como un aviso que se cierra solo;
 * `covered` si lo tapa otra capa; `null` si está y no ocupa sitio en la ventana.
 */
export async function seenContrast(page: Page, selector: string): Promise<SeenContrast | 'covered' | 'gone' | null> {
  const text = await page.evaluate(
    (wanted, mark, css) => {
      const element = document.querySelector(wanted);
      if (!element) return 'gone' as const;
      //  Al instante: con el desplazamiento suave de la hoja, la foto sale de donde la letra ya no está.
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const style = getComputedStyle(element);
      //  Donde está la letra, y no toda la caja: ni la raya bajo una pestaña ni el punto de una leyenda
      //  son el fondo de su nombre.
      //  Un campo no tiene letra dentro del documento, y se mira entero por dentro del borde.
      const own = Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      const words = document.createRange();
      if (own.length) {
        words.setStartBefore(own[0]);
        words.setEndAfter(own[own.length - 1]);
      } else words.selectNodeContents(element);
      const written = element.matches('input, textarea, select') ? new DOMRect() : words.getBoundingClientRect();
      const box = written.width ? written : element.getBoundingClientRect();
      const { clientLeft: left = 0, clientTop: top = 0 } = written.width ? {} : element;
      const x = Math.max(0, box.left + left);
      const y = Math.max(0, box.top + top);
      const width = Math.min(innerWidth, box.right - left) - x;
      const height = Math.min(innerHeight, box.bottom - top) - y;
      if (width < 1 || height < 1) return null;
      //  Lo que un menú abierto tapa no lo lee nadie, y su fondo no es el de la letra que hay debajo. Una
      //  capa translúcida sí deja leer: esa se mide con ella puesta.
      const covered = [[1, 1], [width - 1, 1], [width / 2, height / 2], [1, height - 1], [width - 1, height - 1]].some(([dx, dy]) => {
        const above = document.elementsFromPoint(x + dx, y + dy);
        const mine = above.findIndex((at) => at.contains(element) || element.contains(at));
        return above.slice(0, Math.max(0, mine)).some((at) => /^rgb\(/.test(getComputedStyle(at).backgroundColor));
      });
      if (covered) return 'covered' as const;
      let opacity = 1;
      for (let at: Element | null = element; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
      //  24 px, o 18,66 px en negrita, es texto grande: le basta 3:1 (WCAG 1.4.3).
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const sheet = document.createElement('style');
      sheet.id = mark;
      sheet.textContent = css;
      document.head.append(sheet);
      const colour = element instanceof SVGElement ? style.fill : style.color;
      element.setAttribute(mark, '');
      //  La foto se pide en coordenadas del documento, y la caja está en las de la ventana: se separan en
      //  cuanto el documento se desplaza, y salía la foto de otro texto.
      const { pageLeft = 0, pageTop = 0 } = window.visualViewport ?? {};
      return { colour, opacity, wanted: large ? 3 : 4.5, clip: { x: x + pageLeft, y: y + pageTop, width, height } };
    },
    selector,
    MARK,
    WITHOUT_TEXT,
  );
  if (!text || typeof text === 'string') return text;
  const photo = await page.screenshot({ clip: text.clip, encoding: 'base64', captureBeyondViewport: false });
  return page.evaluate(
    async (png, { colour, opacity, wanted }, mark, share) => {
      document.getElementById(mark)?.remove();
      const measured = document.querySelector(`[${mark}]`);
      //  Se fue antes de la foto, o durante: lo que salió en ella es lo que tenía detrás.
      if (!measured) return 'gone' as const;
      measured.removeAttribute(mark);
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(picture.width, picture.height);
      const pen = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
      //  El navegador interpreta el color de la letra, venga escrito como venga.
      pen.fillStyle = colour;
      pen.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
      pen.clearRect(0, 0, 1, 1);
      pen.drawImage(picture, 0, 0);
      const { data } = pen.getImageData(0, 0, picture.width, picture.height);
      const behind = new Map<number, number>();
      for (let i = 0; i < data.length; i += 4) {
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        behind.set(key, (behind.get(key) ?? 0) + 1);
      }
      const light = (channels: number[]) => {
        const [red, green, blue] = channels.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const strength = (a / 255) * opacity;
      let worst = { ratio: 21, colours: '' };
      const common = Math.max(...behind.values());
      for (const [key, count] of behind) {
        //  En un degradado ningún color ocupa mucho: ahí cuentan todos los que se repiten como el que más.
        if (count < Math.min((data.length / 4) * share, common)) continue;
        const back = [key >> 16, (key >> 8) & 255, key & 255];
        const letter = [r, g, b].map((value, i) => value * strength + back[i] * (1 - strength));
        const [high, low] = [light(letter), light(back)].sort((one, other) => other - one);
        const ratio = (high + 0.05) / (low + 0.05);
        if (ratio < worst.ratio) worst = { ratio: Math.round(ratio * 100) / 100, colours: `${colour} sobre rgb(${back.join(', ')})` };
      }
      return { ...worst, wanted };
    },
    photo as string,
    text,
    MARK,
    BACKGROUND_SHARE,
  );
}
