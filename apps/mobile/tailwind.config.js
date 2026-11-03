/** @type {import('tailwindcss').Config} */
// Colours, fonts and motion come from @arena/config (tokens.json). The mobile app is dark-only for
// now, so themeable colours are the dark literals rather than the CSS variables the web preset uses.
const tokens = require('@arena/config/tokens.json');

module.exports = {
  // The app is dark-only; 'class' lets the runtime set the scheme (userInterfaceStyle) without error.
  darkMode: 'class',
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: { ...tokens.color, rank: tokens.rank },
      // React Native needs one loaded face per weight, so weights are separate families.
      fontFamily: {
        sans: ['Geist_400Regular'],
        'sans-medium': ['Geist_500Medium'],
        'sans-semibold': ['Geist_600SemiBold'],
        mono: ['GeistMono_400Regular'],
        'mono-medium': ['GeistMono_500Medium'],
      },
    },
  },
  plugins: [],
};
