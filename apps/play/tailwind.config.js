import preset from '@arena/config/tailwind-preset';

/** @type {import('tailwindcss').Config} */
export default {
  presets: [preset],
  // labels.ts holds the shared health classes (bg-ok, text-warn, ...).
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../packages/core/src/labels.ts'],
};
