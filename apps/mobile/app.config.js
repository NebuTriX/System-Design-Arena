// Extends app.json with values that come from the design tokens (the app is dark-only for now).
const tokens = require('@arena/config/tokens.json');

module.exports = ({ config }) => ({
  ...config,
  name: 'System Design Arena',
  userInterfaceStyle: 'dark',
  backgroundColor: tokens.color.bg,
  android: {
    ...config.android,
    adaptiveIcon: { ...config.android.adaptiveIcon, backgroundColor: tokens.color.bg },
  },
  web: { ...config.web, output: 'single' },
  plugins: config.plugins.map((p) =>
    Array.isArray(p) && p[0] === 'expo-splash-screen'
      ? ['expo-splash-screen', { ...p[1], backgroundColor: tokens.color.bg }]
      : p,
  ),
});
