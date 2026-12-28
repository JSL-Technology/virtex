import { type Rgb, ensureContrast, generateScale, mix, readableTextOn } from './color';

export type AccentTheme = 'light' | 'dark';

/**
 * La superficie más difícil de cada tema para un texto: la más oscura en claro y la más clara en
 * oscuro. Un acento que se lee en ella se lee en todas. Coincide con `--surface-active` en
 * `_theme.scss`; si dejara de ser la más difícil, `tools/verify-contrast.mjs` falla, porque prueba
 * marcas de todos los matices contra todas las superficies del CSS compilado.
 */
const HARDEST_SURFACE: Record<AccentTheme, Rgb> = {
  light: { r: 232, g: 236, b: 243 },
  dark: { r: 51, g: 51, b: 51 },
};

/** Cuánto se tiñe de marca un fondo: lo elegido, y lo elegido con el cursor encima. */
const TINT: Record<AccentTheme, { surface: number; hover: number; border: number }> = {
  light: { surface: 0.08, hover: 0.14, border: 0.24 },
  dark: { surface: 0.14, hover: 0.2, border: 0.32 },
};

export interface BrandAccent {
  /** Relleno: el color de la marca, tal cual. */
  readonly solid: Rgb;
  readonly solidHover: Rgb;
  readonly solidActive: Rgb;
  /** El texto que va encima del relleno. */
  readonly onSolid: Rgb;
  /** La marca como texto o icono sobre cualquier superficie de la aplicación. */
  readonly text: Rgb;
  readonly tint: { surface: number; hover: number; border: number };
}

/**
 * Los papeles que cumple el color que elige una empresa.
 *
 * Un mismo color no puede ser relleno y texto: el relleno lleva letras encima y el texto va sobre
 * la superficie. Se conserva el matiz y se ajusta solo la luminosidad del texto.
 *
 * Se calculaba contra el fondo de la aplicación (`--surface-canvas`), el más fácil de todos, y
 * con un valor que el tema oscuro ya no usa. El menú activo y la fila elegida van sobre fondos
 * teñidos de marca, y ahí la misma letra quedaba por debajo de 4.5:1 (auditoría V-15).
 */
export function brandAccent(accent: Rgb, theme: AccentTheme): BrandAccent {
  const scale = generateScale(accent);
  const tint = TINT[theme];
  // Teñida, la superficie se acerca a la marca o se aleja de ella: hay que leerse en las dos.
  const plain = HARDEST_SURFACE[theme];
  const tinted = mix(plain, accent, tint.hover);
  return {
    solid: accent,
    solidHover: theme === 'dark' ? scale[400] : scale[600],
    solidActive: theme === 'dark' ? scale[300] : scale[700],
    onSolid: readableTextOn(accent),
    text: ensureContrast(ensureContrast(accent, tinted, 4.5), plain, 4.5),
    tint,
  };
}
