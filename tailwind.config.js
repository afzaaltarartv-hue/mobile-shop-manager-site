/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0b1220",
        panel: "#121c2c",
        line: "#263449",
        mint: "#38d9a9",
        amber: "#f5b84b",
        danger: "#f87171",
      },
      boxShadow: {
        card: "0 12px 34px rgba(0,0,0,.18)",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
      },
    },
  },
  plugins: [],
};
