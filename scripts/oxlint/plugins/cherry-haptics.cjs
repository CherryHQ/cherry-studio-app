const { rules } = require('../cherryUiPlugin.cjs');

module.exports = {
  meta: { name: 'cherry-haptics' },
  rules: {
    'no-press-in-trigger': rules['no-press-in-trigger'],
  },
};
