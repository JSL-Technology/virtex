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
        // The thread that validates against them: Node loads it as it is, so it is not bundled.
        {
          input: './src/app/einvoicing/regimes/do',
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
