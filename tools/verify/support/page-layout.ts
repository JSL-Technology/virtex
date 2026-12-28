import type { Page } from 'puppeteer';

/** El ancho de un teléfono de los más pequeños, y el que fija WCAG 1.4.10. */
export const PHONE = 320;

/**
 * Lo que a 320 px queda fuera de la ventana.
 *
 * ## Qué cuenta como fuera
 *
 * WCAG 1.4.10 pide que nada se pierda y que no haya que desplazar la página **en los dos sentidos**.
 * Así que un botón al que solo se llega empujando la página de lado está tan mal como uno cortado:
 * la primera versión de esta medida lo daba por alcanzable, y dejó pasar el selector de categoría de
 * la depreciación fiscal, medio fuera de la pantalla.
 *
 * Se desplaza de lado, y vale, lo que es de dos dimensiones por naturaleza: una tabla, una rejilla,
 * un texto preformateado. Y una fila de pestañas, que es una lista de una sola línea. Un lienzo
 * (`data-canvas`) no se desplaza: se arrastra y se aleja, y lo que hay en él está siempre a mano. La
 * hoja de cálculo también lo es: se mueve dentro de sí, y sus cabeceras fijas son otra tabla que la sigue.
 */
const SCROLLS_SIDEWAYS = 'table, [role="grid"], [role="tablist"], pre, svg, canvas';

export async function cutAtTheEdge(page: Page, shot?: `${string}.png`): Promise<string[]> {
  const before = page.viewport();
  await page.setViewport({ width: PHONE, height: 640 });
  // Cortado es lo que sigue en el mismo sitio en dos medidas seguidas: una gráfica se redibuja en medio
  // segundo, y a mitad de camino tiene fuera de la ventana lo que un instante después está dentro.
  let cut = await outside(page);
  for (let was = ''; cut.length > 0 && cut.join() !== was; ) {
    was = cut.join();
    cut = await outside(page);
  }
  if (shot) await page.screenshot({ path: shot });
  if (before) await page.setViewport(before);
  return cut;
}

async function outside(page: Page): Promise<string[]> {
  await page.evaluate(() => new Promise((done) => setTimeout(done, 250)));
  return page.evaluate((sideways) => {
    const scrolled = (element: Element): boolean => {
      if (element.closest('[data-canvas]')) return true;
      if (!element.closest(sideways)) return false;
      for (let box = element.parentElement; box; box = box.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth) return true;
      }
      return false;
    };
    //  Escrito solo para quien escucha la pantalla: su caja recorta a un píxel lo que lleva dentro.
    const unseen = (element: Element): boolean => {
      for (let box: Element | null = element; box; box = box.parentElement) {
        const { width, height } = box.getBoundingClientRect();
        if ((width <= 2 || height <= 2) && getComputedStyle(box).overflow !== 'visible') return true;
      }
      return false;
    };
    return Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        if (box.width < 2 || box.height < 2 || (box.right <= innerWidth + 1 && box.left >= -1)) return false;
        if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
        // Solo lo que dice o hace algo: la caja que se pasa sin contenido propio no le falta a nadie.
        const says = Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        return (says || element.matches('button, a[href], input, select, textarea, img, canvas')) && !scrolled(element) && !unseen(element);
      })
      .map((element) => {
        const { left, right } = element.getBoundingClientRect();
        const name = `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${Array.from(element.classList).map((one) => `.${one}`).join('')}`;
        return `${name} «${(element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)}» [${Math.round(left)}–${Math.round(right)}]`;
      });
  }, SCROLLS_SIDEWAYS);
}

/**
 * Los selectores de archivo que no todos pueden usar.
 *
 * El navegador los dibuja en SU idioma, así que se ocultan y se ve su etiqueta. Ocultarlos con
 * `display: none` los saca del teclado, y ocultarlos bien deja el foco en algo que no se ve: la etiqueta
 * tiene que enseñarlo. Uno que abre un botón no cuenta: el botón ya es del teclado.
 */
export async function filePickersOutOfReach(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const before = document.activeElement as HTMLElement | null;
    const found = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).flatMap((picker) => {
      const label = picker.labels?.[0];
      const name = `«${(label?.textContent || label?.title || picker.id || '').replace(/\s+/g, ' ').trim().slice(0, 50)}»`;
      if (picker.checkVisibility() && picker.getBoundingClientRect().width > 2) return [`${name} lo dibuja el navegador, en su idioma`];
      if (!label?.checkVisibility()) return [];
      if (!picker.checkVisibility()) return [`${name} solo se abre con el ratón`];
      if (picker.disabled) return [];
      picker.focus({ focusVisible: true } as FocusOptions);
      return getComputedStyle(label).outlineStyle === 'none' ? [`${name} recibe el foco y no se ve`] : [];
    });
    before?.focus();
    return found;
  });
}

/** El título de una pantalla: cuántos hay, a qué tamaño y a qué distancia del borde empieza lo suyo. */
export interface Heading {
  titles: string[];
  size: number;
  /** Del borde de la ventana del documento a lo primero de la cabecera: el título, o la flecha de volver. */
  margin: number;
}

/** Qué clase de pantalla es, para saber cómo ha de empezar. */
export type ScreenKind = 'window' | 'settings' | 'notice' | 'canvas';

/** Un título de 24 px, y a 24 px del borde: en Ajustes, además, tras los 300 del índice. */
const TITLE_SIZE = 24;
const TITLE_MARGIN: Partial<Record<ScreenKind, number>> = { window: 24, settings: 324 };

/**
 * Lo que la cabecera de una pantalla hace distinto de las demás, o `null`.
 *
 * Un aviso va centrado, así que de él solo se mira el título. Un lienzo tiene su propia barra de
 * herramientas y su nombre va en ella, al tamaño de una barra; pero un título sí tiene: es lo que un
 * lector de pantalla lee al llegar.
 */
export function headingProblem({ titles, size, margin }: Heading, kind: ScreenKind): string | null {
  if (titles.length !== 1) return titles.length ? `${titles.length} títulos de primer nivel: «${titles.join('», «')}»` : 'sin título de primer nivel';
  if (kind === 'canvas') return null;
  if (size !== TITLE_SIZE) return `«${titles[0]}» a ${size} px; las demás, a ${TITLE_SIZE}`;
  const expected = TITLE_MARGIN[kind];
  return expected !== undefined && margin !== expected ? `«${titles[0]}» empieza a ${margin} px del borde; las demás, a ${expected}` : null;
}

/**
 * Cómo empieza la pantalla. Toda ventana del producto empieza igual —un título, del mismo tamaño, en
 * el mismo sitio—: pasar de una a otra no mueve nada de lo que ya se había encontrado (V-16).
 */
export async function headingOf(page: Page): Promise<Heading> {
  return page.evaluate(() => {
    const seen = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && element.getBoundingClientRect().height > 2;
    const place = document.querySelector('[role="dialog"]') ?? document.querySelector('main') ?? document.body;
    const titles = Array.from(place.querySelectorAll('h1')).filter((title) => title.checkVisibility({ visibilityProperty: true }));
    const names = titles.map((one) => (one.textContent ?? '').replace(/\s+/g, ' ').trim());
    //  Uno escrito solo para quien escucha la pantalla cuenta como título, y no tiene dónde medirse.
    const title = titles.find(seen);
    if (!title) return { titles: names, size: 0, margin: 0 };
    const header = title.closest('header') ?? title.parentElement ?? title;
    const pane = title.closest('.dv-view, .dockview-panel, [role="dialog"]') ?? place;
    const left = Math.min(
      ...Array.from(header.querySelectorAll('h1, h1 *, button, a[href]')).filter(seen).map((element) => element.getBoundingClientRect().left),
    );
    return {
      titles: names,
      size: parseFloat(getComputedStyle(title).fontSize),
      margin: Math.round(left - pane.getBoundingClientRect().left),
    };
  });
}
