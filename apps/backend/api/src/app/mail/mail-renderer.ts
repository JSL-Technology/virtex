import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import * as Handlebars from 'handlebars';
import { I18nService } from '../i18n/i18n.service';
import { registerMailPartials } from './mail-brand';
import { mailTemplateHelpers } from './mail-template.helpers';

/** Beside the compiled bundle in production (`webpack.config.js` copies the folder), beside this file otherwise. */
export const MAIL_TEMPLATES_DIR = join(__dirname, 'templates');

/**
 * Turns a template name and a context into the HTML that is sent — exactly that HTML.
 *
 * ## Why it is ours
 *
 * `@nestjs-modules/mailer` did this, and passed every message through a CSS inliner on the way out.
 * The inliner deletes the `<style>` element once it has copied its rules onto the elements, and a
 * media query cannot be copied onto an element: every message left without its dark mode and its
 * phone layout. The template test compiled the files by itself, so it saw them and passed. The
 * library also brought MJML and a mail previewer into the production image, some sixty packages
 * that nothing here loads and that carried most of its known vulnerabilities (R-20).
 *
 * What an element needs to look right is written on the element, by hand, in the templates; the
 * `<style>` element carries only what cannot be written there. Nothing rewrites the result.
 *
 * ## What it guarantees
 *
 * - One Handlebars instance of its own: the printed documents compile with theirs, and neither sees
 *   the other's helpers or partials.
 * - Strict mode: a variable a template prints and the context does not carry fails instead of leaving
 *   a blank. Handlebars does not check the ones passed on to a helper or a partial (`value=code`):
 *   those are covered by `mail-templates.spec.ts`, which renders every template with its context.
 * - Every template is parsed when the API starts. A syntax error stops the start, not a password
 *   reset at the bottom of a queue.
 * - A template is one of the files of the folder, by name. A name never becomes a path.
 */
@Injectable()
export class MailRenderer {
  private readonly templates: ReadonlyMap<string, Handlebars.TemplateDelegate>;

  constructor(i18n: I18nService) {
    const handlebars = Handlebars.create();
    handlebars.registerHelper(mailTemplateHelpers(i18n));
    registerMailPartials(handlebars, MAIL_TEMPLATES_DIR);
    this.templates = new Map(
      readdirSync(MAIL_TEMPLATES_DIR)
        .filter((file) => file.endsWith('.hbs'))
        .map((file) => {
          const source = readFileSync(join(MAIL_TEMPLATES_DIR, file), 'utf8');
          return [file.slice(0, -'.hbs'.length), handlebars.compile(handlebars.parse(source), { strict: true })];
        }),
    );
  }

  /** The names a job may ask for. */
  names(): string[] {
    return [...this.templates.keys()].sort();
  }

  render(template: string, context: Record<string, unknown>): string {
    const compiled = this.templates.get(template);
    if (!compiled) throw new Error(`There is no mail template named "${template}". Known: ${this.names().join(', ')}.`);
    return compiled(context);
  }
}
