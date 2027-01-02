const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');
const TsConfigPathsPlugin = require('tsconfig-paths-webpack-plugin');

module.exports = {
  output: {
    path: join(__dirname, '../../../dist/apps/backend/api'),
    clean: true,
    // env-gating-allow: build-time bundler options (source maps, optimisation). Not a runtime
    // security control, and it runs before the application exists.
    ...(process.env.NODE_ENV !== 'production' && {
      devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    }),
  },
  resolve: {
    plugins: [
      new TsConfigPathsPlugin({
        configFile: join(__dirname, 'tsconfig.app.json'),
      }),
    ],
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      tsConfig: './tsconfig.app.json',
      assets: [
        './src/assets',
        {
          input: './src/app/mail/templates',
          glob: '**/*.hbs',
          output: 'templates',
        },
        // Printed documents live apart from the e-mail templates. Both folders used to land in
        // `templates/`, and the e-mail's `invoice.hbs` overwrote the printed invoice's, so every
        // PDF, print view and e-mail attachment rendered the e-mail body with its placeholders.
        {
          input: './src/app/invoices/templates',
          glob: '**/*.hbs',
          output: 'templates/documents',
        },
        // The DGII's official e-CF schemas, which every Dominican comprobante is validated against
        // before it is signed (einvoicing/regimes/do/dgii-xsd.ts). Read from the copy the repository
        // keeps of the DGII's publication, so there is one file and it is the authority's.
        {
          input: join(__dirname, '../../../docs/fiscal/do-republica-dominicana/05-xsd'),
          glob: '*.xsd',
          output: 'dgii-xsd',
        },
        // The SII's official DTE schemas: every Chilean DTE and the EnvioDTE that carries it are
        // validated against them before they are sent (einvoicing/regimes/cl/sii-xsd.ts). Kept as
        // files, in one folder, because each includes or imports the others by file name.
        {
          input: join(__dirname, '../../../docs/fiscal/cl-chile/02-xsd/schema_dte_extraido'),
          glob: '*.xsd',
          output: 'sii-xsd',
        },
        // The SEFAZ's official NF-e schemas (Pacote de Liberação 010i v1.03): every NF-e is validated
        // against them once it is signed (einvoicing/regimes/br/nfe-xsd.ts). Kept as files, in one
        // folder, because each includes or imports the others by file name.
        {
          input: join(__dirname, '../../../docs/fiscal/br-brasil/02-xsd/PL_010i_v1.03/NFe'),
          glob: '*.xsd',
          output: 'nfe-xsd',
        },
        // The thread that validates against them: Node loads it as it is, so it is not bundled.
        {
          input: './src/app/einvoicing/regimes',
          glob: '*.worker.mjs',
          output: '.',
        },
        // The in-app help the assistant searches, indexed at start-up (ai/help/help.service.ts).
        {
          input: './src/app/ai/help/articles',
          glob: '**/*.md',
          output: 'help',
        },
      ],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      sourceMaps: true,
    }),
  ],
};
