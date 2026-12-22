const { rules } = require('../cherryUiPlugin.cjs');

module.exports = {
  meta: { name: 'cherry-reanimated' },
  rules: {
    'no-native-deps-array': rules['no-native-deps-array'],
  },
};
