module.exports = function (api) {
  // jest-expo calls itself "metro". Keep both Jest transforms out of Metro's watched worklets.
  const isJest = api.caller(
    (caller) => caller?.bundler === 'jest' || caller?.name === 'babel-jest',
  );

  return {
    presets: ['babel-preset-expo'],
    overrides: [
      {
        // Keep each guide a separate module so changing only its text invalidates its cache.
        test: (filename) =>
          typeof filename === 'string' &&
          /[/\\]packages[/\\]mobile-skills[/\\]skills[/\\].+\.(md|txt)$/.test(filename),
        plugins: [
          () => ({
            parserOverride(source, options, parse) {
              return parse('module.exports = ' + JSON.stringify(source) + ';', options);
            },
          }),
        ],
      },
      {
        // Match Metro's inlineRequires in Jest. CherryUI composites share native
        // controls across variants. Load each control only when its variant uses it.
        // Function matcher avoids Babel's ConfigError when Metro calls loadPartialConfigSync() without a filename.
        test: (filename) =>
          typeof filename === 'string' &&
          !filename.includes('__tests__') &&
          /(?:^|\/)packages\/ui\/src\/(?:components\/.*\.tsx?|(?:motion|materials|layout|utils)\/index\.ts)$/.test(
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
          bundleMode: !isJest,
          importForwarding: { moduleNames: ['remend'] },
        },
      ],
    ],
  };
};
