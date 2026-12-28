/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        industrial: {
          // Light-colored, executive alabaster & slate satin palette (NO black, NO blue)
          bg: "#F8FAFC",              // Soft pearlescent porcelain / clean engineering vellum
          bgSubtle: "#F1F5F9",        // Warm alabaster secondary background
          surface: "#FFFFFF",         // Crisp milk-glass card surface
          surfaceHover: "#F8FAFC",    // Hover card surface
          card: "rgba(255, 255, 255, 0.88)",
          glass: "rgba(255, 255, 255, 0.75)",
          glassBorder: "rgba(148, 163, 184, 0.28)", // Fine platinum slate border
          accent: "#0D9488",          // Precision industrial Teal / Verdigris
          accentHover: "#0F766E",
          accentViolet: "#7C3AED",   // Engineering violet
          cyan: "#059669",            // Precision emerald green
          bronze: "#D97706",          // Polished warm bronze
          success: "#10B981",         // Metrology nominal green
          warning: "#F59E0B",         // Metrology tolerance warning amber
          failure: "#E11D48",         // Critical defect ruby red
          textPrimary: "#0F172A",     // Deep charcoal slate (high contrast, ultra-readable)
          textSecondary: "#64748B",   // Neutral graphite stone
          textMuted: "#94A3B8",       // Subtle guidance text
          gridLine: "rgba(148, 163, 184, 0.15)"
        }
      },
      fontFamily: {
        mono: ["JetBrains Mono", "SF Mono", "Fira Code", "monospace"],
        sans: ["Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"]
      },
      backdropBlur: {
        glass: "16px",
        heavy: "24px"
      },
      boxShadow: {
        glass: "0 4px 20px -2px rgba(15, 23, 42, 0.06), 0 2px 6px -1px rgba(15, 23, 42, 0.04)",
        glow: "0 0 16px rgba(13, 148, 136, 0.20)",
        successGlow: "0 0 16px rgba(16, 185, 129, 0.22)",
        dangerGlow: "0 0 16px rgba(225, 29, 72, 0.22)"
      }
    },
  },
  plugins: [],
}
