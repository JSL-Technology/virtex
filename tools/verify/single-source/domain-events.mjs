/**
 * What one module announces and others react to.
 *
 * An event was a word repeated at both ends, with the shape of what travels written by hand at each.
 * Nothing compared the two: a credit note was announced without its company, so no process started by
 * one ever ran; a sign-in from the other side of the world, a debit note and a cancelled invoice were
 * announced under names nobody listened to (audit 2026-12-27, FU-05).
 *
 * Caught: a name announced or listened to as a word, an event declared twice, one that nobody
 * announces, one that nobody hears, and the bus registered twice. The compiler catches the rest: `announce` and
 * `@OnDomainEvent` take the declared event, and with it what it carries.
 */
const DECLARED = /\b([A-Z][A-Z0-9_]*)\s*[:=]\s*domainEvent<[\s\S]*?>\(\s*(['"`])(.*?)\2/g;
/** The ways of hearing one: a method, or a process that starts from it. */
const HEARD = /\b(?:OnDomainEvent|startedBy)\(\s*(?:\w+\.)?([A-Z][A-Z0-9_]*)/g;
const MENTIONED = /\b[A-Z][A-Z0-9_]*\b/g;
const IMPORTS = /\bimport\b[^;]*;/g;
const BUS = /\bEventEmitterModule\s*\.\s*forRoot\(/g;

const blank = (text) => text.replace(/[^\n]/g, ' ');

export const rule = {
  id: 'domain-events',
  owner: '`domainEvent`, `announce` and `@OnDomainEvent` (`common/events/domain-event.ts`)',
  roots: ['apps/backend/api/src'],
  extensions: ['.ts'],
  outside: [/\.spec\.ts$/, /\/testing\//, /\.testing\.ts$/, /\/common\/events\/domain-event\.ts$/, /\/database\/migrations\//, /\/websockets\//],
  *find({ code }) {
    for (const match of code.matchAll(/@OnEvent\(/g)) yield { at: match.index, what: 'listens for an event by its name' };
    for (const match of code.matchAll(/\.emitAsync\(/g)) yield { at: match.index, what: 'waits for its listeners, which nobody can: what they throw is swallowed' };
    for (const match of code.matchAll(/\b(?:events?|bus|\w*[eE]mitter)\??\.emit\(/g)) yield { at: match.index, what: 'announces something without declaring what it carries' };
  },
  *across(files) {
    const events = new Map();
    const named = new Map();
    const heard = new Set();
    const announced = new Set();
    let bus = null;
    for (const file of files) {
      const code = file.code.replace(IMPORTS, blank);
      const here = new Set();
      for (const match of code.matchAll(DECLARED)) {
        const [, constant, , name] = match;
        const place = { file, at: match.index };
        if (named.has(name)) yield { ...place, what: `declares «${name}», which \`${named.get(name)}\` already is` };
        named.set(name, constant);
        events.set(constant, { ...place, name });
        here.add(constant);
      }
      const listening = new Set();
      for (const match of code.matchAll(HEARD)) {
        heard.add(match[1]);
        listening.add(match.index + match[0].length - match[1].length);
      }
      for (const match of code.matchAll(MENTIONED)) {
        if (!listening.has(match.index) && !here.has(match[0])) announced.add(match[0]);
      }
      for (const match of code.matchAll(BUS)) {
        if (bus) yield { file, at: match.index, what: `registers the bus again: with an option of its own it is another one, and what is announced on one is not heard on the other`, use: `the one of ${bus}` };
        bus ??= file.path;
      }
    }
    for (const [constant, { name, ...place }] of events) {
      if (!announced.has(constant)) yield { ...place, what: `declares «${name}», which nobody announces`, use: 'it, or remove it' };
      if (!heard.has(constant)) yield { ...place, what: `declares «${name}», which nobody hears`, use: 'it, or remove it' };
    }
  },
};
