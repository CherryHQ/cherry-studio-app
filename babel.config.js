module.exports = function (api) {
  api.cache(true);

  return {
    presets: ['babel-preset-expo'],
    overrides: [
      {
        // Match Metro's inlineRequires in Jest so reading a token or capability
        // doesn't initialize unrelated native views from the same entry point.
        // Function matcher avoids Babel's ConfigError when Metro calls loadPartialConfigSync() without a filename.
        test: (filename) =>
          typeof filename === 'string' &&
          /(?:^|\/)packages\/ui\/src\/(?:components|motion|materials|layout|utils)\/index\.ts$/.test(
            filename.replace(/\\/g, '/'),
          ),
        env: {
          test: { presets: [['babel-preset-expo', { lazyImports: () => true }]] },
        },
      },
    ],
    plugins: [
      // Must precede class-property transforms. Legacy mode matches the desktop
      // lifecycle decorators, which pass every argument explicitly and therefore
      // need neither the 2023-11 proposal nor emitDecoratorMetadata.
      ['@babel/plugin-proposal-decorators', { version: 'legacy' }],
      ['inline-import', { extensions: ['.sql'] }],
      [
        'react-native-worklets/plugin',
        {
          bundleMode: true,
          importForwarding: { moduleNames: ['remend'] },
        },
      ],
    ],
  };
};
