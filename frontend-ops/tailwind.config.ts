import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cf: {
          sky: 'var(--cf-sky)',
          'sky-hover': 'var(--cf-sky-hover)',
          cyan: 'var(--cf-cyan)',
          surface: 'var(--cf-surface)',
          apricot: 'var(--cf-apricot)',
          'apricot-hover': 'var(--cf-apricot-hover)',
          ink: 'var(--cf-ink)',
          navy: 'var(--cf-navy)',
          muted: 'var(--cf-muted)',
          umber: 'var(--cf-umber)',
          border: 'var(--cf-border)',
          'border-strong': 'var(--cf-border-strong)',
          'obat-bebas': 'var(--cf-obat-bebas)',
          'obat-terbatas': 'var(--cf-obat-terbatas)',
          'obat-keras': 'var(--cf-obat-keras)',
          danger: 'var(--cf-danger)',
          success: 'var(--cf-success)',
        },
      },
      fontFamily: {
        display: ['var(--font-plus-jakarta)', 'system-ui', 'sans-serif'],
        sans: ['var(--font-inter)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        pill: 'var(--radius-pill)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        nav: 'var(--shadow-nav)',
        modal: 'var(--shadow-modal)',
      },
      transitionTimingFunction: {
        clinical: 'var(--ease-clinical)',
      },
      transitionDuration: {
        micro: 'var(--dur-micro)',
        base: 'var(--dur-base)',
        panel: 'var(--dur-panel)',
      },
    },
  },
  plugins: [],
};

export default config;
