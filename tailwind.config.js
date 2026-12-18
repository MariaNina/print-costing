// Tailwind 3 + DaisyUI 4. Theme tokens: Sukat3D brand (light + dark).
import daisyui from 'daisyui';

const shared = {
  secondary: '#334155', 'secondary-content': '#FFFFFF',
  neutral: '#334155', 'neutral-content': '#FFFFFF',
  'base-100': '#FFFFFF', 'base-200': '#F8FAFC', 'base-300': '#E2E8F0', 'base-content': '#0F172A',
  info: '#0369A1', 'info-content': '#FFFFFF',
  success: '#15803D', 'success-content': '#FFFFFF',
  warning: '#FBBF24', 'warning-content': '#422006',
  error: '#B91C1C', 'error-content': '#FFFFFF',
  '--rounded-box': '0.75rem', '--rounded-btn': '0.5rem', '--rounded-badge': '9999px',
  '--animation-btn': '0.15s', '--animation-input': '0.15s', '--btn-focus-scale': '1',
  '--border-btn': '1px', '--tab-radius': '0.5rem',
};
const sharedDark = {
  ...shared,
  secondary: '#CBD5E1', 'secondary-content': '#0F172A',
  neutral: '#334155', 'neutral-content': '#F1F5F9',
  'base-100': '#0F172A', 'base-200': '#1E293B', 'base-300': '#334155', 'base-content': '#E2E8F0',
  info: '#38BDF8', 'info-content': '#082F49',
  success: '#4ADE80', 'success-content': '#052E16',
  error: '#F87171', 'error-content': '#450A0A',
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,html}'],
  darkMode: ['class', '[data-theme$="-dark"]'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'Arial', 'sans-serif'] },
    },
  },
  plugins: [daisyui],
  daisyui: {
    themes: [
      { sukat: { ...shared, primary: '#0F766E', 'primary-content': '#FFFFFF', accent: '#0F766E', 'accent-content': '#FFFFFF' } },
      { 'sukat-dark': { ...sharedDark, primary: '#2DD4BF', 'primary-content': '#042F2E', accent: '#2DD4BF', 'accent-content': '#042F2E' } },
    ],
    darkTheme: 'sukat-dark',
    logs: false,
  },
};
