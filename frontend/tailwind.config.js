/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Sofia Sans Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        // German reading text in the lesson e-book
        serif: ['"Vollkorn Variable"', 'Georgia', 'ui-serif', 'serif'],
        // For labels, table headers and tags: keeps long German compounds on one line
        condensed: ['"Sofia Sans Condensed Variable"', '"Sofia Sans Variable"', 'ui-sans-serif', 'sans-serif'],
      },
      colors: {
        // Schwarz-Rot-Gold, one job each: black = act, red = fix, gold = achieved
        de: {
          black: '#17191C', // primary buttons, active nav
          ink: '#17191C', // text
          red: '#C4161C', // mistakes and retry only
          'red-dark': '#9E1116', // red text on light backgrounds
          'red-soft': '#FBECEC',
          gold: '#FFCE00',
          'gold-soft': '#FFF6CC',
          // Darker gold for chart marks: plain gold is only 1.5:1 on white,
          // this one passes 3:1 (checked with the dataviz palette validator).
          'gold-deep': '#B08A00',
          // Neutrals
          paper: '#F5F6F7', // page background
          slate: '#5E6670', // secondary text
          line: '#E3E6EA', // hairlines and borders
        },
      },
    },
  },
  plugins: [],
}
