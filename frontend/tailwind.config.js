/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#20251f',
        muted: '#778078',
        paper: '#f7f8f5',
        leaf: '#287a54',
        lime: '#c9ed73',
        line: '#e8ebe5',
      },
      boxShadow: {
        soft: '0 18px 50px rgba(30, 49, 35, .07)',
        card: '0 2px 8px rgba(30, 49, 35, .035)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
