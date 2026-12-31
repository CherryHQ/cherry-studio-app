const { rules } = require('../cherryUiPlugin.cjs');

module.exports = {
  meta: { name: 'cherry-ui' },
  rules: {
    'no-presentation-props': rules['no-presentation-props'],
    'no-icon-presentation-props': rules['no-icon-presentation-props'],
    'no-input-color-overrides': rules['no-input-color-overrides'],
    'no-arbitrary-spacing-radius': rules['no-arbitrary-spacing-radius'],
    'no-arbitrary-pixel-size': rules['no-arbitrary-pixel-size'],
    'no-static-inline-style': rules['no-static-inline-style'],
    'no-raw-black-white': rules['no-raw-black-white'],
    'no-numeric-border-radius': rules['no-numeric-border-radius'],
    'no-numeric-font-weight': rules['no-numeric-font-weight'],
    'no-identical-ternary-style': rules['no-identical-ternary-style'],
    'no-square-press-background': rules['no-square-press-background'],
    'no-flattenable-rounded-view': rules['no-flattenable-rounded-view'],
  },
};
