/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: "rgb(0 0 0 / <alpha-value>)",
        paper2: "rgb(9 9 11 / <alpha-value>)",
        paper3: "rgb(17 17 19 / <alpha-value>)",
        raised: "rgb(24 24 27 / <alpha-value>)",
        ink: "rgb(237 237 237 / <alpha-value>)",
        ink2: "rgb(161 161 170 / <alpha-value>)",
        muted: "rgb(152 152 161 / <alpha-value>)",
        brass: "rgb(201 138 59 / <alpha-value>)",
        brassink: "rgb(9 9 11 / <alpha-value>)",
        coral: "rgb(212 116 121 / <alpha-value>)",
        ok: "rgb(76 195 138 / <alpha-value>)",
        warn: "rgb(201 138 59 / <alpha-value>)",
        danger: "rgb(229 72 77 / <alpha-value>)",
        background: "rgb(0 0 0 / <alpha-value>)",
        surface: "rgb(17 17 19 / <alpha-value>)",
        primary: "rgb(244 244 245 / <alpha-value>)",
        accent: "rgb(201 138 59 / <alpha-value>)",
      },
      fontFamily: {
        display: "var(--font-display)",
        body: "var(--font-body)",
        sans: "var(--font-body)",
        serif: "var(--font-display)",
        mono: "var(--font-mono)",
      },
      borderColor: {
        rule: "var(--color-rule)",
        rule2: "var(--color-rule-2)",
      },
      borderRadius: {
        tag: "var(--radius-tag)",
        input: "var(--radius-input)",
        card: "var(--radius-card)",
        panel: "var(--radius-panel)",
      },
      fontSize: {
        micro: ["12px", { lineHeight: "16px", letterSpacing: "0em" }],
      },
      transitionTimingFunction: {
        out: "var(--ease-out)",
      },
      transitionDuration: {
        short: "var(--dur-short)",
        reveal: "var(--dur-reveal)",
      },
      animation: {
        fade: "fadeIn var(--dur-reveal) var(--ease-out)",
        "slide-in-left": "slideInLeft 220ms var(--ease-out)",
        "sheet-up": "sheetUp 240ms var(--ease-out)",
      },
      keyframes: {
        fadeIn: {
          from: { opacity: "0", transform: "translateY(6px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        slideInLeft: {
          from: { transform: "translateX(-100%)" },
          to: { transform: "translateX(0)" },
        },
        sheetUp: {
          from: { transform: "translateY(10px)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
      },
    },
  },
  plugins: [],
};
