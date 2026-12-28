/**
 * Everything that has to stay true about the translations, checked in one place.
 *
 * ## Why one script and not six
 *
 * The checks that existed before this were spread across three specs and two scripts, each reading
 * the catalogues its own way, and between them they still let all of the following ship:
 *
 *  - 1.883 keys whose segments were Spanish, because nothing said what a key looks like;
 *  - 23 values where the Spanish entry held English text — parity passed, since the key was present
 *    in all three files and only a human could see the language was wrong;
 *  - four composed key families (`settings.fiscal.capability.*`, `billing.subscription_status.*`
 *    and two more) that resolved to nothing, so the missing-translation handler humanised the last
 *    segment and a Spanish screen read "Past due";
 *  - two keys used in production code and defined nowhere — `auth.impersonation.started` and
 *    `.stopped`, on the notice that says an administrator is impersonating a user;
 *  - 386 keys nothing referenced, reported but never failed, so the count only ever rose.
 *
 * Each check below exists because something in that list got through.
 *
 *     node tools/i18n/verify-catalogues.mjs
 *     node tools/i18n/verify-catalogues.mjs --json     # machine-readable summary
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY_PATTERN, PLURAL_SUFFIXES, normaliseSegment } from './lib/keys.mjs';
import { valuesIn } from './lib/declared-values.mjs';
import { LANGUAGES, OUTPUTS, loadRefusals, loadSource, loadRegional, loadTargets, shippedTo, valueFor } from './build-catalogues.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SOURCE = `${ROOT}/libs/shared/locales/src`;

const failures = [];
const notes = [];
const fail = (check, detail) => failures.push({ check, detail });

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
const source = loadSource();
const regional = loadRegional();
const targets = loadTargets();
const refusals = loadRefusals(source);
const composedFile = JSON.parse(fs.readFileSync(`${SOURCE}/composed-keys.json`, 'utf8'));
// Without a prototype, like `source`: `prefix in composed` must not find `constructor` or `toString`.
const composed = Object.create(null);
const declarationsOf = new Map();
/*
 * A family says its values, or where they are declared: `{ "from": "path#Name" }`. Read there, a new
 * status that has no text fails here instead of reaching the screen as a code between brackets.
 */
function valuesOf(prefix, family) {
  if (Array.isArray(family)) return family;
  const declared = [family.from].flat().flatMap((origin) => {
    const [file, name] = origin.split('#');
    if (!fs.existsSync(`${ROOT}/${file}`)) {
      fail('composed family from nowhere', `composed-keys.json reads ${prefix} from ${file}, which does not exist`);
      return [];
    }
    if (!declarationsOf.has(file)) declarationsOf.set(file, valuesIn(`${ROOT}/${file}`));
    const values = declarationsOf.get(file).get(name);
    if (!values) fail('composed family from nowhere', `composed-keys.json reads ${prefix} from ${origin}, and nothing by that name declares fixed values there`);
    return values ?? [];
  });
  const without = Object.entries(family.without ?? {});
  for (const [value, why] of without) {
    if (!declared.includes(value)) fail('composed family exception out of date', `${prefix} leaves out ${value}, which ${family.from} no longer declares`);
    if (!why) fail('composed family exception out of date', `${prefix} leaves out ${value} without saying why`);
  }
  for (const value of family.and ?? []) {
    if (declared.includes(value)) fail('composed family exception out of date', `${prefix} adds ${value}, which ${family.from} already declares`);
  }
  //  `composeKey` makes one segment of a value whatever its spelling: «invoice.created» is `invoice_created`.
  const values = [...declared, ...(family.and ?? [])].filter((value) => !without.some(([left]) => left === value)).map(normaliseSegment);
  //  An empty list means an open domain: a family whose type could not be read must not pass for one.
  return values.length ? values : ['?'];
}
for (const [prefix, family] of Object.entries(composedFile.families)) composed[prefix] = valuesOf(prefix, family);
/** Prefixes that look like keys and are not — see `not_keys_note` in that file. */
const NOT_KEY_PREFIXES = new Set(composedFile.not_keys ?? []);

/** The catalogue's spelling of a key composed from data. Mirrors `normalizeKey` in shared/types. */
function normalizeKey(key) {
  if (KEY_PATTERN.test(key)) return key;
  return key.split('.').map(normaliseSegment).filter(Boolean).join('.');
}

// ---------------------------------------------------------------------------
// 1. Every key follows the convention.
// ---------------------------------------------------------------------------
for (const key of Object.keys(source)) {
  if (!KEY_PATTERN.test(key)) {
    fail('key convention', `${key} is not dot-separated lower_snake`);
  }
}

// ---------------------------------------------------------------------------
// 2. Every key has every language, or says it is the same in all of them.
// ---------------------------------------------------------------------------
for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) {
    if (typeof entry.literal !== 'string' || !entry.literal.length) {
      fail('empty literal', `${key} declares a literal with no value`);
    }
    continue;
  }
  for (const language of LANGUAGES) {
    if (typeof entry[language] !== 'string' || !entry[language].length) {
      fail('missing language', `${key} has no ${language} value`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3. The three languages agree about which placeholders a message has.
// ---------------------------------------------------------------------------
const placeholdersOf = (text) =>
  [...String(text).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort();

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) continue;
  const [first, ...rest] = LANGUAGES;
  const expected = placeholdersOf(entry[first]).join(',');
  for (const language of rest) {
    const actual = placeholdersOf(entry[language]).join(',');
    if (actual !== expected) {
      fail(
        'placeholder mismatch',
        `${key}: ${first} has [${expected}] and ${language} has [${actual}] — a message that drops ` +
          'a parameter renders the literal {{name}} to a reader',
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 3-bis. A placeholder is written {{name}}.
// ---------------------------------------------------------------------------
/**
 * Both interpolators — the server's (`i18n.service.ts`) and the client's — replace `{{name}}` and
 * nothing else, so a value written with `{name}` passes the parity check above (all three
 * languages agree on having no placeholder) and shows the reader a literal «{name}». Two refusals
 * of the group operations shipped exactly like that.
 *
 * Keys under these prefixes are not read by either interpolator: they are handed to a library that
 * fills them with its own template syntax, and say so here.
 */
const FOREIGN_TEMPLATE_PREFIXES = [
  // `core/i18n/chart-language.ts` passes them to Highcharts' `lang` options, which interpolates
  // `{title}` and `{#eq numPoints 1}…{/eq}` itself.
  'charts.',
];
const SINGLE_BRACE = /(?<!\{)\{([A-Za-z_][\w.]*)\}(?!\})/g;

for (const [key, entry] of Object.entries(source)) {
  if (FOREIGN_TEMPLATE_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
  for (const language of entry.literal !== undefined ? ['literal'] : LANGUAGES) {
    const stray = [...String(entry[language] ?? '').matchAll(SINGLE_BRACE)].map((m) => m[1]);
    if (stray.length) {
      fail(
        'single-brace placeholder',
        `${key} (${language}) writes {${stray.join('}, {')}}: no interpolator reads it, so the reader sees it literally — write {{${stray[0]}}}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 4. A value in the wrong language.
// ---------------------------------------------------------------------------
/**
 * Telling the three languages apart.
 *
 * A Spanish entry holding English text passes every structural check — the key is present in all
 * three files — so this is the only thing that catches it, and it is what let 23 of them ship.
 *
 * Three things make this harder than a word list:
 *
 *  - Spanish and Portuguese share most of their function words, so a naive list reports half the
 *    Portuguese catalogue as Spanish. Orthography separates them: `ñ`, `¿` and `¡` occur in Spanish
 *    and not Portuguese; `ã`, `õ`, `ç` and `ê` occur in Portuguese and not Spanish; and the
 *    `-ción` / `-ção` pair is decisive on its own.
 *  - Some words exist in both with different meanings. Spanish `dos` is the number two while
 *    Portuguese `dos` is a contraction; Spanish `has` is a verb and so is English `has`. Those are
 *    left out entirely rather than weighted.
 *  - JavaScript's `\b` is ASCII, so `leídos` has a word boundary before `dos` — which is how the
 *    first version of this check reported a dozen correct Spanish sentences as Portuguese. The
 *    boundaries here are Unicode letter lookarounds.
 *
 * Two distinct foreign markers are required before failing. One is a loan word, a proper noun or a
 * legal document's name — the Mexican "Constancia de Situación Fiscal" appears verbatim in the
 * Portuguese help text and should.
 */
const B = (words) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu');

const EXCLUSIVE = {
  es: [/[ñ¿¡]/u, /ción(?!\p{L})/iu, B('el|una|muy|pero|hay|más|año|años|aún|También')],
  en: [B('the|is|are|was|were|been|must|cannot|should|would|your|with|this|that|which|there|and')],
  pt: [/[ãõçê]/u, /ção(?!\p{L})/iu, /ções(?!\p{L})/iu, B('não|você|já|até|são|então|muito|seu|sua')],
};

/** How many distinct exclusive markers of a language a text carries. */
const score = (text, language) =>
  EXCLUSIVE[language].filter((pattern) => pattern.test(text)).length;

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) continue;
  for (const language of LANGUAGES) {
    const text = entry[language];
    // Short strings and strings that are mostly interpolation say nothing about their language.
    const words = text.replace(/\{\{[^}]*\}\}/g, ' ').match(/[\p{L}]{2,}/gu) ?? [];
    if (words.length < 4) continue;

    // Its own markers present settles it, whatever else the text contains.
    if (score(text, language) > 0) continue;

    const foreign = LANGUAGES.filter((other) => other !== language && score(text, other) >= 2);
    if (foreign.length === 1) {
      fail(
        'wrong language',
        `${key}: the ${language} value reads as ${foreign[0]} — "${text.slice(0, 70)}"`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 4b. One way of addressing the reader.
// ---------------------------------------------------------------------------
/**
 * Spanish has two second persons and this product used both.
 *
 * 302 strings addressed the reader as "tú" and 32 as "usted", sometimes on the same screen: the
 * sign-in page said "verifica tu correo" and, two lines down, "por favor inicie sesión nuevamente".
 * Neither register is wrong; mixing them reads as two products stapled together, and in a B2B tool
 * sold across Latin America the level of formality is something customers notice.
 *
 * "tú" is the convention here, being what the overwhelming majority of the catalogue already used
 * and what es-419 products (Google Workspace, Microsoft 365) use. The check is on the formal
 * imperative, which is unambiguous; possessives are not checked because "su" is also the third
 * person — "el usuario ha sido bloqueado y su sesión cerrada" is correct and always will be.
 */
const FORMAL_IMPERATIVES = [
  'seleccione', 'ingrese', 'introduzca', 'revise', 'vuelva', 'verifique', 'complete', 'confirme',
  'escoja', 'elija', 'contacte', 'comuníquese', 'espere', 'intente', 'haga', 'cree', 'guarde',
  'edite', 'elimine', 'añada', 'agregue', 'cargue', 'suba', 'descargue', 'active', 'desactive',
  'configure', 'registre', 'deberá', 'podrá', 'tendrá', 'ustedes', 'usted',
  // The same imperatives with their pronoun: «Regístrelas ante la administración tributaria» passed
  // the check on the bare form.
  '(?:regístre|corríja|anúle|cópie|cárgue|revíse|guárde|configúre|compléte|elimíne|verifíque|envíe|fíje|defína|reemíta|cámbie|úse|ábra)(?:lo|la|los|las|le|les|se)',
  '(?:actíve|desactíve|aplíque|redúzca|divída|emíta|devuélva|reábra|respónda|indíque|márque|elíja|escríba|vuélva|inténte|quíte|págue|retíre|reenvíe|decláre|pída|descárgue|agrégue|contácte)(?:lo|la|los|las|le|les|se|nos|me)',
];
const FORMAL = B(FORMAL_IMPERATIVES.join('|'));
/** «Si os pertenece, retirad su registro»: el plural de España, que en América no se usa. */
const PENINSULAR = B("os|vosotr[oa]s|vuestr[oa]s?|[a-záéíóúñ]+(?:áis|éis)");

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined || typeof entry.es !== 'string') continue;
  const match = FORMAL.exec(entry.es);
  if (match) {
    fail(
      'formal register',
      `${key}: the Spanish value addresses the reader as "usted" ("${match[0]}"). This product uses ` +
        `"tú" throughout — "${entry.es.slice(0, 60)}"`,
    );
  }
}

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined || typeof entry.es !== 'string') continue;
  const match = PENINSULAR.exec(entry.es.replace(/\{\{[^}]*\}\}/g, ' '));
  if (match) fail('peninsular plural', `${key}: "${match[0]}" is the plural of Spain; the readers are in the Americas — say "tú", "tu empresa"`);
}

// ---------------------------------------------------------------------------
// 4b ter. The same sentence in two languages.
// ---------------------------------------------------------------------------
/**
 * «Missing OAuth state parameter.» was what the Spanish catalogue said: seven messages of signing
 * in with another account, and a button named «Revoke session» (V-14). A catalogue that has the three
 * languages filled in passes every check of completeness.
 *
 * Two words or more, the same in English and in another language, are a sentence nobody translated. What
 * is the same everywhere because it is a name — «Open Food Facts» — says so by being a `literal`.
 */
const wordsOf = (text) => text.replace(/\{\{[^}]*\}\}/g, ' ').match(/\p{L}{3,}/gu) ?? [];

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) continue;
  for (const language of ['es', 'pt']) {
    if (typeof entry[language] !== 'string' || entry[language] !== entry.en || wordsOf(entry.en).length < 2) continue;
    fail('untranslated', `${key} (${language}) says the same as in English: "${entry.en.slice(0, 70)}" — translate it, or make it a \`literal\` if it is a name`);
  }
}

/**
 * And a text in the wrong column: a Brazilian company's refusal was Portuguese for a reader of Spanish.
 * The two share most of their words and none of these letters. A word quoted from the other language —
 * the name of a document, «Nota de Saída» — goes between «» and is not the reader's language.
 */
const FOREIGN_LETTERS = { es: /[ãõçêôâà]/i, pt: /[ñ¿¡]/i, en: /[ñ¿¡ãõ]/i };
for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) continue;
  for (const [language, letters] of Object.entries(FOREIGN_LETTERS)) {
    const text = String(entry[language] ?? '').replace(/\{\{[^}]*\}\}|«[^»]*»|"[^"]*"/g, ' ');
    if (letters.test(text)) fail('wrong language', `${key} (${language}) is written in another language: "${entry[language].slice(0, 80)}"`);
  }
}

// ---------------------------------------------------------------------------
// 4b bis. No thousands written with a dot.
// ---------------------------------------------------------------------------
/**
 * One Spanish text serves markets that separate thousands with a dot and markets, the Dominican
 * Republic among them, where the dot is the decimal point: «RD$1.000 millones» reads there as one
 * million. A figure that depends on the reader is a parameter, which each screen formats; one written
 * into the text goes without a separator («2000»), or as its only market writes it («RD$1,000»).
 * `1.234,56`, which shows a format, and `0.355`, which is a decimal, are not thousands.
 */
const DOTTED_THOUSANDS = /(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?![.,]?\d)/;

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined || typeof entry.es !== 'string') continue;
  const match = DOTTED_THOUSANDS.exec(entry.es);
  if (match) fail('dotted thousands', `${key}: "${match[0]}" reads as a decimal where the dot is the decimal point — "${entry.es.slice(0, 60)}"`);
}

// ---------------------------------------------------------------------------
// 4c. One variety of each language.
// ---------------------------------------------------------------------------
/**
 * English is written as in the United States and Portuguese as in Brazil, which are the markets the
 * catalogue is for. The Portuguese one mixed both sides of the Atlantic on one screen («Guardar» and
 * «Salvar», «Faturação eletrónica» under a menu that says «Faturamento eletrônico»), and the English
 * one asked to have «authorised» what the next line called «authorized».
 *
 * Only forms the other variety does not use at all are listed, each with what this product writes.
 */
const OTHER_VARIETY = {
  en: [
    [B('(?:author|organ|recogn|real|initial|summar|amort|normal|categor|capital|priorit|maxim|minim|final|util|custom)is(?:e|ed|es|ing|ation|ations)'), '-ize'],
    [B('unrecognised|unrealised|unauthorised'), '-ized'],
    [B('analyse|analysed|analysing'), 'analyze'],
    [B('colours?|labour|behaviours?'), '-or'],
    [B('centres?'), 'center'],
  ],
  pt: [
    [/(?:eletrón|económ|patrimón|anónim)\p{L}*/iu, '-ôn-'],
    [B('regist(?:ar|e|a|ou|os?|ad[oa]s?)'), 'registr-'],
    [B('ficheiros?'), 'arquivo'],
    [B('utilizador(?:es)?'), 'usuário'],
    [B('telemóve(?:l|is)'), 'celular'],
    [B('palavras?-passe'), 'senha'],
    [B('ecrãs?'), 'tela'],
    [B('faturação'), 'faturamento'],
    [B('definições'), 'configurações'],
    [B('gerir'), 'gerenciar'],
    [B('contact(?:o|os|ar|e)'), 'contat-'],
    [B('controlos?'), 'controle'],
    [B('receç(?:ão|ões)'), 'recebimento'],
    [B('fecho'), 'fechamento'],
    [B('equipas?'), 'equipe'],
    [B('comprovativos?'), 'comprovante'],
    [B('(?:está|estão|estamos) a (?:ser|\\p{L}+[aei]r)'), 'gerúndio («está sendo»)'],
    // «A guardar…», «Pedido: a processar»: what the Brazilian reader reads as an instruction.
    [/(?:^|[.:] )A (?!partir|receber|pagar)\p{L}+[aei]r\b(?=.*…)/u, 'gerúndio («salvando…»)'],
    [B('\\p{L}+ámos|detetámos'), '-amos'],
    [B('montantes?'), 'valor'],
    [B('predefinid[oa]s?|por (?:omissão|defeito)'), 'padrão'],
    [B('percentagens?'), 'porcentagem'],
    [B('contabilístic[oa]s?'), 'contábil'],
    [B('noutr[oa]s?'), 'em outro'],
    [B('demasiad[oa]s?'), 'demais'],
    [B('(?:iniciar|inicie|inicia|terminar|termine) sessão'), 'entrar / sair'],
    [B('introduz(?:a|ir)?'), 'digite'],
    [B('separadores|separador (?:nov|do navegador)\\p{L}*'), 'aba'],
    [B('pronto pagamento'), 'à vista'],
    [B('cifrad[oa]s?'), 'criptografado'],
    // The reader is «você». «Tu» slipped in as a possessive and as an imperative at the head of a
    // sentence — «Verifica os dados», «A tua conta» — in almost every sign-in error.
    [B('teus?|tuas?|contigo|tens'), 'seu / você tem'],
    [/(?:^|[.:;] )(?:Tenta|Solicita|Aguarda um|Arrasta|Carrega em|Adiciona|Contacta|Pede um|Verifica (?:[oa]s?|se)|Introduz)(?!\p{L})/u, 'imperativo de você'],
  ],
};

for (const [key, entry] of Object.entries(source)) {
  if (entry.literal !== undefined) continue;
  for (const [language, forms] of Object.entries(OTHER_VARIETY)) {
    const text = String(entry[language] ?? '').replace(/\{\{[^}]*\}\}/g, '');
    for (const [form, ours] of forms) {
      const match = form.exec(text);
      if (match) {
        fail('language variety', `${key}: ${language} says "${match[0]}"; this product writes ${ours} — "${text.slice(0, 70)}"`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4d. A path to a setting is one the reader can follow.
// ---------------------------------------------------------------------------
/**
 * A message that sends the reader to Settings names the section as the menu does. Forty of them said
 * «Ajustes ›» for a menu called «Configuración», and pointed at «Finanzas», «Subsidiarias» or
 * «Cierre», sections that had been renamed or merged: an instruction nobody could follow.
 */
const SETTINGS_ROOT = 'nav.settings';
const SETTINGS_PLACES = Object.entries(source).filter(([key]) => /^settings\.(?:sections_meta\.\w+\.label|groups\.\w+)$/.test(key));

for (const language of LANGUAGES) {
  const root = source[SETTINGS_ROOT]?.[language];
  const places = SETTINGS_PLACES.map(([, entry]) => entry[language] ?? entry.literal);
  for (const [key, entry] of Object.entries(source)) {
    const text = String(entry[language] ?? '');
    if (/(?<!\p{L})Ajustes (?:›|>|→)/u.test(text)) {
      fail('settings path', `${key}: ${language} sends the reader to "Ajustes"; the menu says "${root}"`);
    }
    for (const match of text.matchAll(new RegExp(`(?<!\\p{L})${root} (?:›|>|→) `, 'gu'))) {
      const rest = text.slice(match.index + match[0].length);
      if (!places.some((place) => rest.startsWith(place))) {
        fail('settings path', `${key}: ${language} names "${rest.slice(0, 40)}", which is no section or group of "${root}"`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4e. A path to a page is one the reader can follow.
// ---------------------------------------------------------------------------
/**
 * The same for the modules: «Contabilidad › Reportes › Declaraciones fiscales» named a level the menu
 * does not have, and «Contabilidad › Cuentas predeterminadas» a page that lives in Settings. After a
 * module's name comes a page of that module, by its menu label or its title.
 */
const MANIFESTS = `${ROOT}/apps/core/client-web/src/app/core/modules/manifests`;
const pagesOf = new Map();
for (const file of fs.readdirSync(MANIFESTS).filter((name) => name.endsWith('.manifest.ts'))) {
  let module = null;
  for (const [, field, key] of fs.readFileSync(`${MANIFESTS}/${file}`, 'utf8').matchAll(/(titleKey|labelKey): '([^']+)'/g)) {
    if (field === 'titleKey' && key.startsWith('modules.')) module = key;
    else if (module) pagesOf.set(module, (pagesOf.get(module) ?? new Set()).add(key));
  }
}
if (!pagesOf.size) fail('page path', `no module was read from ${path.relative(ROOT, MANIFESTS)}`);

for (const language of LANGUAGES) {
  for (const [module, keys] of pagesOf) {
    const name = source[module]?.[language] ?? source[module]?.literal;
    if (!name) continue;
    const pages = [...keys].map((key) => source[key]?.[language] ?? source[key]?.literal).filter(Boolean);
    for (const [key, entry] of Object.entries(source)) {
      const text = String(entry[language] ?? '');
      for (const match of text.matchAll(new RegExp(`(?<!\\p{L})${name} (?:›|>|→) `, 'gu'))) {
        const rest = text.slice(match.index + match[0].length);
        // The whole label, not its first word: «Ajustes» is not «Ajustes de inventario».
        if (!pages.some((page) => rest.startsWith(page) && !/^\p{L}/u.test(rest.slice(page.length)))) {
          fail('page path', `${key}: ${language} names "${rest.slice(0, 40)}", which is no page of "${name}"`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4f. A number agrees with its noun.
// ---------------------------------------------------------------------------
/**
 * «1 factura(s) vencida(s)» leaves the reader to finish the sentence, and «1 facturas» is wrong. Both
 * sides choose the singular by themselves (`pluralKey` in shared/types) when the message has one: the
 * text with `{{count}}` is the plural, and beside it goes `<key>_one`. Where the sentence is long, the
 * number goes as a figure and not as its subject: «Hay compras sin clasificar ({{count}}): …».
 */
const BRACKETED_PLURAL = /(?<!http)(?<=\p{L})\((?:s|es|as|os|is|ões|ies)\)/iu;
const COUNTED_NOUN = /\{\{\s*count\s*\}\}[\s-]+(\p{L}{3,}s)(?!\p{L})/gu;
/** Words that end in «s» without being a plural noun. */
const NOT_PLURAL = /^(?:más|menos|mais|has|was|this|deles)$/i;
/** Quantities that are never one, and why. */
const NEVER_ONE = {
  'invoices.detail.regime.notice_repeated': 'only shown for a notice that came more than once',
  'manufacturing.order_bom_ambiguous': 'raised when there is more than one to choose from',
  'data_transfer.too_many_rows': 'raised above the maximum rows of a file',
  'relationship_map.truncated.nodes': 'the limit of documents the map draws',
  'dialog.prompt.reason_too_short': 'the least characters a reason takes',
  'reports.count_accounts_requested_maximum_per_report': 'raised above the maximum accounts of a report',
};
/** Accounting's own texts, being corrected on their branch: this number only goes down. */
const ACCOUNTING_TEXT = /^(?:accounting|journal_entries|fixed_assets|dimensions|recurring_entries|fiscal_returns|audit_adjustments|inflation_adjustment|ledger)\./;
const ACCOUNTING_PENDING = 38;
let accountingPending = 0;

for (const [key, entry] of Object.entries(source)) {
  const texts = LANGUAGES.map((language) => String(entry[language] ?? ''));
  const wrong = texts.some((text) => BRACKETED_PLURAL.test(text))
    ? 'writes the plural in brackets'
    : !/_(?:one|other)$/.test(key) && !(`${key}_one` in source) && texts.some((text) => [...text.matchAll(COUNTED_NOUN)].some(([, noun]) => !NOT_PLURAL.test(noun)))
      ? 'counts something and has no singular'
      : null;
  if (key in NEVER_ONE) {
    if (!wrong) fail('plural', `${key}: NEVER_ONE excuses it and it no longer needs it — remove it`);
  } else if (wrong && ACCOUNTING_TEXT.test(key)) accountingPending += 1;
  else if (wrong) fail('plural', `${key}: ${wrong} — add "${key}_one", or write the number as a figure: "… ({{count}})"`);
}
for (const key of Object.keys(NEVER_ONE)) if (!(key in source)) fail('plural', `${key}: NEVER_ONE names a key that does not exist`);
if (accountingPending > ACCOUNTING_PENDING) {
  fail('plural', `accounting has ${accountingPending} texts whose number does not agree with its noun, and ${ACCOUNTING_PENDING} are declared — write the singular of the new ones`);
} else if (accountingPending < ACCOUNTING_PENDING) notes.push(`accounting: ${accountingPending} texts left whose number does not agree — lower ACCOUNTING_PENDING`);
for (const [locale, patch] of Object.entries(regional)) {
  for (const key of Object.keys(patch)) {
    if (`${key}_one` in source && !(`${key}_one` in patch)) fail('plural', `${locale} rewords ${key} and not "${key}_one", which would say it the other way`);
  }
}

// ---------------------------------------------------------------------------
// 5. Regional patches only name keys that exist.
// ---------------------------------------------------------------------------
for (const [locale, patch] of Object.entries(regional)) {
  for (const key of Object.keys(patch)) {
    if (!(key in source)) {
      fail('stale regional override', `${locale} overrides ${key}, which the base catalogue has not`);
    }
  }
  if (!Object.keys(patch).length) {
    notes.push(`regional/${locale}.json overrides nothing and can be deleted`);
  }
}

// ---------------------------------------------------------------------------
// 6. What the code asks for.
// ---------------------------------------------------------------------------
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.nx', '_shots']);

/**
 * The generated catalogues, excluded by PATH rather than by directory name.
 *
 * Excluding any directory called `i18n` was the obvious shortcut and it was wrong: it also skipped
 * `apps/backend/api/src/app/i18n/` and `apps/core/client-web/src/app/core/i18n/`, which is where the
 * i18n runtime lives. Keys referenced only from there — `errors.not_found` and `errors.forbidden`, in
 * the exception filter — looked unreferenced, and `--prune` deleted them.
 */
const SKIP_PATHS = new Set([
  'apps/core/client-web/src/assets/i18n',
  'apps/backend/api/src/app/i18n/messages',
  'apps/pos/src/assets/i18n',
  'apps/desktop/src/i18n',
]);

function walk(dir, extensions) {
  if (!fs.existsSync(dir)) return [];
  const relative = path.relative(ROOT, dir).split(path.sep).join('/');
  if (SKIP_PATHS.has(relative)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : walk(full, extensions);
    return extensions.test(entry.name) ? [full] : [];
  });
}

/**
 * Every literal that is used as a catalogue key.
 *
 * Deliberately generous: a dotted lower_snake string in quotes is treated as a key wherever it
 * appears. A false positive is a key somebody has to add or a line somebody has to look at; a false
 * negative is a missing translation that reaches a customer.
 */
const KEY_LITERAL = /['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)['"`]/g;
/**
 * A whole key written out.
 *
 * The dotted tail is optional because a handful of keys are a single segment — `app_title` is the
 * product's own name, referenced as `'app_title' | translate`. Requiring two segments is what made
 * the first version of this check report it as an orphan.
 */
const KEY_PREFIX = /['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)\.['"`]|`([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)\.\$\{/g;
/** `composeKey('prefix', …)` — the explicit form. */
const COMPOSE_CALL = /composeKey\(\s*['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)['"`]/g;

const APP_ROOTS = {
  'client-web': `${ROOT}/apps/core/client-web/src`,
  api: `${ROOT}/apps/backend/api/src`,
  pos: `${ROOT}/apps/pos/src`,
  desktop: `${ROOT}/apps/desktop/src`,
};

/**
 * Shared code that names keys without being an application.
 *
 * `libs/shared/ui-i18n` holds the runtime both browser applications use, and it names keys directly:
 * `errors.network` in `resolveErrorKey`, for one. Leaving `libs/` out of the scan made those look
 * unreferenced, and `--prune` deleted them. Read for the orphan check, not attributed to any single
 * application's catalogue.
 */
const SHARED_ROOTS = [`${ROOT}/libs`];

/** Namespaces that are not keys: paths, mime types, package names and the like. */
const NOT_KEYS = /^(?:node|rxjs|zone|jest|process|window|document|console|import|export|https?|data|text|application|image|font|audio|video|multipart|charset|utf|en|es|pt)\b/;

const referenced = {};
for (const [app, root] of Object.entries({ ...APP_ROOTS, shared: SHARED_ROOTS[0] })) {
  const seen = new Map();
  for (const file of walk(root, /\.(ts|html|hbs|js)$/)) {
    if (/\.spec\.ts$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const record = (key) => {
      if (!key || NOT_KEYS.test(key)) return;
      // A quoted word with no dot is usually an object property or an enum value, not a key. Only
      // the handful the catalogue actually defines that way count — `app_title` is the product name.
      if (!key.includes('.') && !(key in source)) return;
      if (!seen.has(key)) seen.set(key, path.relative(ROOT, file));
    };
    for (const m of text.matchAll(KEY_LITERAL)) record(m[1]);
    for (const m of text.matchAll(COMPOSE_CALL)) record(`${m[1]}.*`);
    for (const m of text.matchAll(KEY_PREFIX)) record(`${m[1] ?? m[2]}.*`);
  }
  referenced[app] = seen;
}

/** The keys each application's catalogue actually contains. */
const emitted = Object.fromEntries(
  Object.keys(targets).map((app) => [app, new Set(Object.keys(source).filter(shippedTo(app, targets, refusals)))]),
);

/** Every key a composed family can resolve to, in the catalogue's own spelling. */
const composedKeys = new Set();
const openFamilies = new Set();
for (const [prefix, values] of Object.entries(composed)) {
  if (!values.length) {
    openFamilies.add(prefix);
    continue;
  }
  for (const value of values) composedKeys.add(normalizeKey(`${prefix}.${value}`));
}

// 6a. Every whole key a file names must be in that application's catalogue.
for (const [app, seen] of Object.entries(referenced)) {
  const catalogue = emitted[app];
  // `shared` is not an application and ships no catalogue; its references count for the orphan
  // check and cannot be checked against a target.
  if (!catalogue) continue;
  for (const [key, file] of seen) {
    if (key.endsWith('.*')) continue;
    if (catalogue.has(key)) continue;
    // A plural base resolves through its CLDR suffixes rather than on its own.
    if (PLURAL_SUFFIXES.some((s) => catalogue.has(`${key}_${s}`))) continue;
    // Not every dotted string is a key. One that no catalogue anywhere defines is almost certainly
    // something else — a property path, a route, a feature flag — so only a key the SOURCE knows
    // and this application's catalogue lacks is a routing mistake worth failing on.
    if (key in source) {
      fail(
        'key not shipped to the app that uses it',
        `${app} references ${key} (${file}) but targets.json does not give it the ` +
          `"${key.split('.')[0]}" namespace`,
      );
    }
  }
}

// 6b. Every family a file composes must be declared, or its completeness cannot be checked.
for (const [app, seen] of Object.entries(referenced)) {
  for (const [key, file] of seen) {
    if (!key.endsWith('.*')) continue;
    const prefix = key.slice(0, -2);
    if (prefix in composed) continue;
    if (NOT_KEY_PREFIXES.has(prefix.split('.')[0])) continue;
    // Only complain when the prefix looks like a real catalogue branch.
    const hasChildren = Object.keys(source).some((k) => k.startsWith(`${prefix}.`));
    if (!hasChildren) continue;
    fail(
      'undeclared composed family',
      `${app} composes ${prefix}.<value> (${file}) but composed-keys.json does not declare it, so ` +
        'nothing verifies the values exist and the keys read as orphans',
    );
  }
}

// 6c. Every value a declared family can produce must exist.
for (const [prefix, values] of Object.entries(composed)) {
  if (!values.length) continue;
  for (const value of values) {
    const key = normalizeKey(`${prefix}.${value}`);
    if (!(key in source)) {
      fail(
        'composed key missing',
        `${prefix}.${value} resolves to ${key}, which is not defined (${Array.isArray(composedFile.families[prefix]) ? 'listed in composed-keys.json' : `declared by ${[composedFile.families[prefix].from].flat().join(', ')}`})`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 6d. Every catalogue key a market DECLARES must exist.
// ---------------------------------------------------------------------------
/*
 * The market catalogue (`apps/backend/api/src/app/markets/`) is data: a market declares the label
 * of a field an authority asks for, of each of its coded options, of the number on a supplier's
 * document. Those labels travel to the browser as `labelKey`/`helpKey` and are translated there.
 *
 * Check 6a cannot catch a mistake in one, because a key that NO catalogue defines is not an error
 * there (most dotted strings in code are not keys). Here the shape is unambiguous — a declared
 * `labelKey` is a key, always — so a key that is not defined is a dotted identifier on a screen,
 * and it fails. A market that declares no key at all is fine: the label it carries is then its own
 * words, which is what an authority's untranslated term should stay.
 */
const MARKETS_ROOT = `${ROOT}/apps/backend/api/src/app/markets`;
const DECLARED_KEY = /\b(?:labelKey|helpKey|nameKey|titleKey|descriptionKey)\s*:\s*['"`]([^'"`]+)['"`]/g;
for (const file of walk(MARKETS_ROOT, /\.ts$/)) {
  if (/\.spec\.ts$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(DECLARED_KEY)) {
    // The catalogue's own spelling: a key built from an authority's code (`fiscal.do.B01`) is
    // looked up the way the runtime looks it up.
    const key = normalizeKey(match[1]);
    if (key in source) continue;
    if (PLURAL_SUFFIXES.some((suffix) => `${key}_${suffix}` in source)) continue;
    fail(
      'market declares a key the catalogue does not define',
      `${path.relative(ROOT, file)} declares ${match[1]}, which no base catalogue defines ` +
        `(looked up as ${key}): the screen would print the key itself`,
    );
  }
}

// ---------------------------------------------------------------------------
// 6e. Every key a localized error is raised with must be in the API's catalogue.
// ---------------------------------------------------------------------------
/*
 * The same blind spot as 6d, for refusals: `new BadRequestError('storage.upload_too_large', …)`
 * names a key the exception filter translates, and a key no catalogue defines is answered as the
 * key itself — `storage.upload_too_large` on the screen of the person whose upload was refused.
 * Check 6a lets it through (an undefined dotted string is usually not a key); here the shape is
 * unambiguous. Five refusals had reached the code that way, unnoticed, before this check existed.
 *
 * The classes are read from `localized.exception.ts` itself, so a new one is checked from the day
 * it is written.
 */
const LOCALIZED_EXCEPTIONS = `${ROOT}/apps/backend/api/src/app/i18n/localized.exception.ts`;
const ERROR_CLASSES = [...fs.readFileSync(LOCALIZED_EXCEPTIONS, 'utf8').matchAll(/export class (\w+)\s+extends\s+\w+\s+implements\s+LocalizedError/g)].map((m) => m[1]);
if (!ERROR_CLASSES.length) fail('localized errors', `no localized error class found in ${path.relative(ROOT, LOCALIZED_EXCEPTIONS)}`);
const RAISED_KEY = new RegExp(`\\bnew\\s+(?:${ERROR_CLASSES.join('|')})\\(\\s*['"\`]([^'"\`$]+)['"\`]`, 'g');
for (const file of walk(APP_ROOTS.api, /\.ts$/)) {
  if (/\.spec\.ts$/.test(file)) continue;
  // Code only: a usage example in a doc comment names a key nobody raises.
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const match of text.matchAll(RAISED_KEY)) {
    const key = match[1];
    if (emitted.api.has(key)) continue;
    if (PLURAL_SUFFIXES.some((suffix) => emitted.api.has(`${key}_${suffix}`))) continue;
    fail(
      'error raised with a key the API does not ship',
      `${path.relative(ROOT, file)} raises ${key}, which ${key in source ? "targets.json does not give the API" : 'no base catalogue defines'}: the reader would see the key itself`,
    );
  }
}

// ---------------------------------------------------------------------------
// 6f. Every key a browser screen translates by its shape must exist.
// ---------------------------------------------------------------------------
/*
 * The same blind spot as 6d and 6e, in the browser applications. Check 6a lets an undefined dotted
 * string through because most of them are not keys — but three shapes always are:
 *
 * - a literal piped straight into the translate pipe: `{{ 'inventory.lots.title' | translate }}`;
 * - a static template attribute whose name ends in `Key` or `key`: `titleKey="inventory.lots.title"`
 *   — the shell components (`vx-page`, `vx-document-shell`) translate those inputs themselves;
 * - a TypeScript property whose name ends in `Key` holding a literal: `{ titleKey: 'page_titles.x' }`.
 *
 * A key in one of those shapes that the application's catalogue lacks is printed on the screen as
 * `[[the.key]]` (V4: the stock-lot list shipped its title and subtitle that way, unnoticed by every
 * check until a live screenshot showed them).
 */
const PIPED_KEY = /['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]\s*\|\s*translate\b/g;
const ATTRIBUTE_KEY = /\s[a-zA-Z]*[kK]ey="([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)"/g;
const PROPERTY_KEY = /\b[a-zA-Z]*Key\s*:\s*['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]/g;
for (const app of ['client-web', 'pos']) {
  const catalogue = emitted[app];
  if (!catalogue) continue;
  for (const file of walk(APP_ROOTS[app], /\.(ts|html)$/)) {
    if (/\.spec\.ts$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const shapes = file.endsWith('.html') ? [PIPED_KEY, ATTRIBUTE_KEY] : [PIPED_KEY, PROPERTY_KEY];
    for (const shape of shapes) {
      for (const match of text.matchAll(shape)) {
        const key = match[1];
        if (catalogue.has(key)) continue;
        if (PLURAL_SUFFIXES.some((suffix) => catalogue.has(`${key}_${suffix}`))) continue;
        fail(
          'screen translates a key its catalogue lacks',
          `${path.relative(ROOT, file)} translates ${key}, which ${key in source ? `targets.json does not ship to ${app}` : 'no base catalogue defines'}: the screen would print [[${key}]]`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 6g. A message with a placeholder is asked for with its value.
// ---------------------------------------------------------------------------
/**
 * Asked for without parameters, «No encontramos {{name}}» reaches the reader with its braces. It
 * passes every check above: the key exists, it is used, and the three languages agree on the
 * placeholder. Three toasts shipped so, among them the one that says a product was deactivated.
 *
 * Only the calls whose whole argument is the literal key are read: `showSuccess('x.saved')`,
 * `instant('x.saved')`, `'x.saved' | translate`. One given a variable, or a second argument, is
 * somebody else's to fill.
 */
const TRANSLATED_ALONE = [
  /\b(?:showError|showSuccess|showWarning|showInfo|instant|stream|get)\(\s*['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]\s*\)/g,
  /['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]\s*\|\s*translate\b(?!\s*:)/g,
];
/** Texts that show a placeholder on purpose: they teach the reader how one is written. */
const SHOWS_PLACEHOLDERS = new Set(['workflow_engine.designer.templated_hint']);

for (const [app, root] of Object.entries({ ...APP_ROOTS, shared: SHARED_ROOTS[0] })) {
  for (const file of walk(root, /\.(ts|html)$/)) {
    if (/\.spec\.ts$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of TRANSLATED_ALONE) {
      for (const [, key] of text.matchAll(pattern)) {
        const written = String(source[key]?.es ?? source[key]?.literal ?? '');
        const [, placeholder] = /\{\{\s*([\w.]+)\s*\}\}/.exec(written) ?? [];
        if (!placeholder || SHOWS_PLACEHOLDERS.has(key)) continue;
        fail(
          'placeholder without a value',
          `${app} shows ${key} (${path.relative(ROOT, file)}) without parameters: the reader sees «{{${placeholder}}}»`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Keys nothing references.
// ---------------------------------------------------------------------------
const allReferenced = new Set();
for (const seen of Object.values(referenced)) {
  for (const key of seen.keys()) allReferenced.add(key);
}

const orphans = [];
for (const key of Object.keys(source)) {
  if (allReferenced.has(key)) continue;
  if (composedKeys.has(key)) continue;
  if ([...openFamilies].some((prefix) => key.startsWith(`${prefix}.`))) continue;
  // A plural variant is reached through its base.
  const withoutSuffix = key.replace(new RegExp(`_(${PLURAL_SUFFIXES.join('|')})$`), '');
  if (withoutSuffix !== key && allReferenced.has(withoutSuffix)) continue;
  // A parent whose whole branch is composed.
  if ([...allReferenced].some((ref) => ref.endsWith('.*') && key.startsWith(ref.slice(0, -1)))) continue;
  orphans.push(key);
}

/**
 * `--prune` deletes them.
 *
 * Kept behind a flag rather than done automatically, and with a second, independent check before
 * anything is removed: every candidate is searched for again as an EXACT quoted token across every
 * source file. The reference scan above is pattern-based and a pattern can be wrong; deleting a key
 * that is actually used turns into a dotted identifier on a customer's screen, so the cost of being
 * wrong here is not symmetric and one more pass is cheap.
 */
if (orphans.length && process.argv.includes('--prune')) {
  const quoted = new RegExp(
    `['"\`](${orphans.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})['"\`]`,
    'g',
  );
  const stillUsed = new Set();
  for (const [, root] of Object.entries(APP_ROOTS)) {
    for (const file of walk(root, /\.(ts|html|hbs|js)$/)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(quoted)) stillUsed.add(m[1]);
    }
  }

  const removable = orphans.filter((k) => !stillUsed.has(k));
  let removed = 0;
  for (const file of fs.readdirSync(`${SOURCE}/base`)) {
    if (!file.endsWith('.json')) continue;
    const full = `${SOURCE}/base/${file}`;
    const entries = JSON.parse(fs.readFileSync(full, 'utf8'));
    const next = Object.fromEntries(
      Object.entries(entries).filter(([key]) => !removable.includes(key)),
    );
    const gone = Object.keys(entries).length - Object.keys(next).length;
    if (!gone) continue;
    removed += gone;
    if (Object.keys(next).length) {
      fs.writeFileSync(full, `${JSON.stringify(next, null, 2)}\n`);
    } else {
      fs.rmSync(full);
    }
  }
  // A patch that overrides a key the base no longer has is stale by construction, so the regional
  // files are cleaned in the same pass rather than left for the next run to complain about.
  let patchesCleaned = 0;
  for (const file of fs.readdirSync(`${SOURCE}/regional`)) {
    if (!file.endsWith('.json')) continue;
    const full = `${SOURCE}/regional/${file}`;
    const entries = JSON.parse(fs.readFileSync(full, 'utf8'));
    const next = Object.fromEntries(
      Object.entries(entries).filter(([key]) => key.startsWith('$') || !removable.includes(key)),
    );
    const gone = Object.keys(entries).length - Object.keys(next).length;
    if (!gone) continue;
    patchesCleaned += gone;
    fs.writeFileSync(full, `${JSON.stringify(next, null, 2)}\n`);
  }

  console.log(`pruned ${removed} orphan keys`);
  if (patchesCleaned) console.log(`  regional overrides dropped with them: ${patchesCleaned}`);
  if (stillUsed.size) {
    console.log(`  kept ${stillUsed.size} the reference scan had missed:`);
    for (const key of [...stillUsed].slice(0, 20)) console.log(`     ${key}`);
  }
  console.log('  run `node tools/i18n/build-catalogues.mjs` to regenerate the catalogues');
  process.exit(0);
}

if (orphans.length) {
  fail(
    'orphan keys',
    `${orphans.length} keys are defined and referenced by nothing. Delete them, or declare the ` +
      `family in composed-keys.json if the leaf is built at runtime:\n       ` +
      orphans.slice(0, 40).join('\n       ') +
      (orphans.length > 40 ? `\n       … and ${orphans.length - 40} more` : ''),
  );
}

// ---------------------------------------------------------------------------
// 8. The generated catalogues match the source.
// ---------------------------------------------------------------------------
for (const [app, dir] of Object.entries(OUTPUTS)) {
  if (!targets[app]) continue;
  for (const language of LANGUAGES) {
    const file = `${dir}/${language}.json`;
    if (!fs.existsSync(file)) {
      fail('catalogue not generated', `${path.relative(ROOT, file)} is missing`);
      continue;
    }
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const key of emitted[app]) {
      const expected = valueFor(source[key], language);
      if (onDisk[key] !== expected) {
        fail(
          'catalogue out of date',
          `${path.relative(ROOT, file)} disagrees with the source at ${key}. Run ` +
            '`node tools/i18n/build-catalogues.mjs`',
        );
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const summary = {
  keys: Object.keys(source).length,
  namespaces: new Set(Object.keys(source).map((k) => k.split('.')[0])).size,
  locales: Object.keys(regional).length,
  composedFamilies: Object.keys(composed).length,
  referenced: allReferenced.size,
  failures: failures.length,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ summary, failures, notes }, null, 2));
} else {
  console.log(
    `${summary.keys} keys · ${summary.namespaces} namespaces · ${summary.locales} regional patches · ` +
      `${summary.composedFamilies} composed families`,
  );
  for (const note of notes) console.log(`  note: ${note}`);
  if (failures.length) {
    console.error(`\n${failures.length} problems:\n`);
    const byCheck = new Map();
    for (const { check, detail } of failures) {
      if (!byCheck.has(check)) byCheck.set(check, []);
      byCheck.get(check).push(detail);
    }
    for (const [check, details] of byCheck) {
      console.error(`  ${check} (${details.length})`);
      for (const detail of details.slice(0, 25)) console.error(`     ${detail}`);
      if (details.length > 25) console.error(`     … and ${details.length - 25} more`);
    }
  } else {
    console.log('\nAll checks passed.');
  }
}

process.exit(failures.length ? 1 : 0);
