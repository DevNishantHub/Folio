/** @type {import('tailwindcss').Config} */
export default {
  // Stops hover styles sticking after a tap on touch screens.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      black: '#000000',
      white: '#FFFFFF',
      bg: 'var(--bg)',
      surface: 'var(--surface)',
      'surface-muted': 'var(--surface-muted)',
      fg: 'var(--fg)',
      'fg-secondary': 'var(--fg-secondary)',
      'fg-muted': 'var(--fg-muted)',
      border: 'var(--border)',
      'border-strong': 'var(--border-strong)',
      'btn-primary-bg': 'var(--btn-primary-bg)',
      'btn-primary-fg': 'var(--btn-primary-fg)',
      'skeleton-base': 'var(--skeleton-base)',
      'skeleton-sheen': 'var(--skeleton-sheen)',
    },
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
        serif: ['Georgia', '"Times New Roman"', 'Times', 'serif'],
      },
      borderRadius: {
        none: '0px',
        sm: '2px',
        DEFAULT: '4px',
        md: '6px',
        lg: '8px',
        full: '9999px',
      },
    },
  },
  plugins: [],
};
