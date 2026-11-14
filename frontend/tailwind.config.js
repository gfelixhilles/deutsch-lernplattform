/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Colours of the German flag (Schwarz-Rot-Gold)
        de: {
          black: '#000000',
          ink: '#1A1A1A', // softer black for large surfaces
          red: '#DD0000',
          'red-dark': '#B00000', // hover / pressed
          'red-soft': '#FDECEC',
          gold: '#FFCE00',
          'gold-soft': '#FFF6CC',
          // Darker gold for chart marks: plain gold is only 1.5:1 on white,
          // this one passes 3:1 (checked with the dataviz palette validator).
          'gold-deep': '#B08A00',
        },
      },
    },
  },
  plugins: [],
}
