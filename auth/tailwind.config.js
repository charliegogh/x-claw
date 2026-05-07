/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{vue,js,ts,jsx,tsx}'
  ],
  corePlugins: {
    preflight: false
  },
  theme: {
    extend: {
      screens: {
        'sm': { raw: '(min-width: 640px)' },
        'md': { raw: '(min-width: 768px)' },
        'lg': { raw: '(min-width: 1024px)' },
        'xl': { raw: '(min-width: 1280px)' },
        '2xl': { raw: '(min-width: 1536px)' }
      }
    }
  },
  darkMode: ['selector', '[data-mode="dark"]']
}

