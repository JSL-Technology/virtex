/**
 * How strictly the compiler reads the code.
 *
 * `tsconfig.base.json` says it for the whole repository and `tsconfig.angular.json` adds what only
 * the two Angular applications have. The web client answered on its own with `"strict": false`, so
 * what the base demanded of everybody was not checked in the largest program of the product: 33
 * places that could be handed nothing and 81 names nobody read, among them the passkeys an account
 * already has, which the server looked up and never sent (audit 2026-12-27, FU-02).
 *
 * Caught: any option that decides how strict the compiler is, written in another configuration. One
 * with a reason of its own says it beside the option.
 */
const STRICTNESS =
  /"(strict\w*|alwaysStrict|noImplicit\w+|noUnused\w+|noFallthrough\w+|noUnchecked\w+|noPropertyAccess\w+|exactOptional\w+|useUnknown\w+|allowUn\w+|suppress\w+|checkJs|typeCheckHostBindings|fullTemplateTypeCheck)"\s*:\s*(\w+)/g;

export const rule = {
  id: 'compiler-rules',
  owner: '`tsconfig.base.json`, or `tsconfig.angular.json` for the two Angular applications',
  roots: ['apps', 'libs', 'tools', 'tsconfig.json'],
  extensions: ['.json'],
  outside: [/(?:^|\/)(?!tsconfig[^/]*\.json$)[^/]+$/],
  *find({ code }) {
    for (const match of code.matchAll(STRICTNESS)) yield { at: match.index, what: `sets \`${match[1]}: ${match[2]}\` for one project` };
  },
};
