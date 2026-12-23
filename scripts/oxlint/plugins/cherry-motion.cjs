const { rules } = require('../cherryUiPlugin.cjs');

module.exports = {
  meta: { name: 'cherry-motion' },
  rules: {
    'no-inline-motion-config': rules['no-inline-motion-config'],
    'require-reduce-motion': rules['require-reduce-motion'],
    'no-layout-animated-style': rules['no-layout-animated-style'],
    'no-keyboard-layout-animated-style': rules['no-keyboard-layout-animated-style'],
    'no-manual-press-scale': rules['no-manual-press-scale'],
  },
};
