import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  // Colours come from app/globals.css, which holds the light and the dark value of each.
  theme: {
    extend: {
      colors: {
        white: "rgb(var(--c-white) / <alpha-value>)",
        slate: { 50: "rgb(var(--c-slate-50) / <alpha-value>)", 100: "rgb(var(--c-slate-100) / <alpha-value>)", 200: "rgb(var(--c-slate-200) / <alpha-value>)", 300: "rgb(var(--c-slate-300) / <alpha-value>)", 400: "rgb(var(--c-slate-400) / <alpha-value>)", 500: "rgb(var(--c-slate-500) / <alpha-value>)", 600: "rgb(var(--c-slate-600) / <alpha-value>)", 700: "rgb(var(--c-slate-700) / <alpha-value>)", 800: "rgb(var(--c-slate-800) / <alpha-value>)", 900: "rgb(var(--c-slate-900) / <alpha-value>)" },
        red: { 50: "rgb(var(--c-red-50) / <alpha-value>)", 200: "rgb(var(--c-red-200) / <alpha-value>)", 300: "rgb(var(--c-red-300) / <alpha-value>)", 600: "rgb(var(--c-red-600) / <alpha-value>)", 700: "rgb(var(--c-red-700) / <alpha-value>)", 800: "rgb(var(--c-red-800) / <alpha-value>)" },
        green: { 700: "rgb(var(--c-green-700) / <alpha-value>)", 800: "rgb(var(--c-green-800) / <alpha-value>)" },
        amber: { 50: "rgb(var(--c-amber-50) / <alpha-value>)", 300: "rgb(var(--c-amber-300) / <alpha-value>)", 700: "rgb(var(--c-amber-700) / <alpha-value>)", 800: "rgb(var(--c-amber-800) / <alpha-value>)", 900: "rgb(var(--c-amber-900) / <alpha-value>)" },
        blue: { 300: "rgb(var(--c-blue-300) / <alpha-value>)", 700: "rgb(var(--c-blue-700) / <alpha-value>)" },
      },
    },
  },
  plugins: [],
};

export default config;
