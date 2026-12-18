/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        pine: {
          50: "#eff5f0",
          100: "#dce9df",
          700: "#315c46",
          800: "#254936",
          900: "#183528",
        },
        oat: "#f7f8f5",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        card: "0 16px 48px -30px rgba(28, 54, 39, 0.25)",
      },
    },
  },
  plugins: [],
};
