import { isMassUnit } from './mass-units.contract';

/**
 * What a scale answers when asked for the weight, and how the till reads it (doc 15, V6;
 * docs/arquitectura/dispositivos-de-tienda.md).
 *
 * Counter scales speak over a serial line (RS-232, or USB presenting one). They differ in framing
 * but agree on the content: a status, a signed weight with its decimal point, a unit. The till
 * reads the two families that cover the scales sold in the region:
 *
 * - **Header-comma** (A&D, and the many that copy it): `ST,GS,+001.234kg` — `ST` stable, `US`
 *   unstable, `OL` overload; `GS` gross, `NT` net.
 * - **Framed weight** (the "8217"-style protocol of Toledo-type retail scales, and plain-text
 *   scales): optional STX, the weight (`001.234`, maybe a unit), optional status characters
 *   (`?` moving), CR/ETX. A scale that sends no unit weighs in the unit it is set to.
 *
 * A weight is only ever charged when the scale says it is stable and positive: the till never
 * rings up a weight that was still moving.
 */
export type ScaleReading =
  | { status: 'stable'; weight: number; unit: string }
  | { status: 'unstable' | 'overload' | 'underload' | 'zero' | 'unreadable' };

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  KG: 'KG',
  G: 'G',
  LB: 'LB',
  OZ: 'OZ',
};

/** One reply line, as received (framing characters included). `defaultUnit`: the unit the scale is set to. */
export function readScaleReply(reply: string, defaultUnit = 'KG'): ScaleReading {
  // Drop framing and control characters; keep what is printable.
  const text = Array.from(reply, (char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : char;
  })
    .join('')
    .trim();
  if (!text) return { status: 'unreadable' };

  const header = /^(ST|US|OL|QT),(GS|NT|TR)?,?\s*([+-]?\s*[\d.]+)\s*([A-Za-z]+)?$/i.exec(text);
  if (header) {
    const status = header[1].toUpperCase();
    if (status === 'OL') return { status: 'overload' };
    if (status === 'US') return { status: 'unstable' };
    return weighed(header[3], header[4], defaultUnit);
  }

  if (/^[-\s]*(OL|OVER|OVERLOAD|\^+|H+)\b/i.test(text)) return { status: 'overload' };
  if (/^(UL|UNDER|_+|L+)\b/i.test(text)) return { status: 'underload' };
  const plain = /^([+-]?\s*\d+(?:\.\d+)?)\s*([A-Za-z]{1,2})?\s*([?MSU]*)$/i.exec(text);
  if (!plain) return { status: 'unreadable' };
  // `?` and `M` are the framed protocols' "still moving"; `U` an explicit unstable flag.
  if (/[?MU]/i.test(plain[3] ?? '')) return { status: 'unstable' };
  return weighed(plain[1], plain[2], defaultUnit);
}

function weighed(figure: string, unitText: string | undefined, defaultUnit: string): ScaleReading {
  const weight = Number(figure.replace(/\s+/g, ''));
  if (!Number.isFinite(weight)) return { status: 'unreadable' };
  if (weight < 0) return { status: 'underload' };
  if (weight === 0) return { status: 'zero' };
  const unit = unitText ? UNIT_ALIASES[unitText.toUpperCase()] : defaultUnit.toUpperCase();
  if (!unit || !isMassUnit(unit)) return { status: 'unreadable' };
  return { status: 'stable', weight, unit };
}
