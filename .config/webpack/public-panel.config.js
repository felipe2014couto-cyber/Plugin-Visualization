const path = require('path');
const CopyWebpackPluginModule = require('copy-webpack-plugin');
const CopyWebpackPlugin = CopyWebpackPluginModule.default || CopyWebpackPluginModule;

const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'dist/pims-display-preview-panel');

module.exports = {
  mode: 'production',
  context: root,
  entry: path.join(root, 'src/grafana/publicDisplayPanelModule.tsx'),
  devtool: 'source-map',
  output: {
    path: output,
    filename: 'module.js',
    chunkFilename: '[name].[contenthash:8].js',
    library: { type: 'amd' },
    publicPath: '/public/plugins/pims-display-preview-panel/',
    uniqueName: 'pims-display-preview-panel',
    clean: true,
  },
  externals: [
    { 'amd-module': 'module' },
    'lodash', 'jquery', 'moment', 'react', 'react-dom', 'rxjs',
    '@emotion/css', '@emotion/react', '@grafana/data', '@grafana/runtime', '@grafana/ui',
  ],
  module: {
    rules: [{
      test: /\.[tj]sx?$/,
      exclude: /node_modules/,
      use: {
        loader: 'swc-loader',
        options: {
          jsc: {
            target: 'es2015',
            parser: { syntax: 'typescript', tsx: true, decorators: false, dynamicImport: true },
          },
        },
      },
    }],
  },
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx'],
  },
  optimization: { minimize: true },
  plugins: [new CopyWebpackPlugin({ patterns: [
    { from: path.join(root, 'pims-display-preview-panel/plugin.json'), to: 'plugin.json' },
    { from: path.join(root, 'pims-display-preview-panel/README.md'), to: 'README.md' },
    { from: path.join(root, 'img/logo-visualization.png'), to: 'img/logo-visualization.png' },
    { from: path.join(root, 'LICENSE'), to: 'LICENSE', toType: 'file' },
  ] })],
};
