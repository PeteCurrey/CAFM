import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';

/**
 * Work Sans, self-hosted.
 *
 * The variable font is committed rather than fetched from Google at build time: the build
 * then needs no network, nothing about the user is sent to a third party when a page
 * loads, and the typeface cannot change under us. Two subsets — Latin and Latin Extended —
 * cover UK addresses and European client names.
 *
 * Licensed under the SIL Open Font License 1.1; see `src/app/fonts/OFL.txt`.
 */
const workSans = localFont({
  src: [
    { path: './fonts/work-sans-latin.woff2', weight: '200 400', style: 'normal' },
    { path: './fonts/work-sans-latin-ext.woff2', weight: '200 400', style: 'normal' },
  ],
  variable: '--font-work-sans',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

export const metadata: Metadata = {
  title: { default: 'CAFM', template: '%s · CAFM' },
  description: 'Compliance-grade facilities management for UK FM contractors.',
};

export const viewport: Viewport = {
  themeColor: '#f3f2f1',
  // The mobile app is used one-handed, in gloves. Allow zoom; never lock it.
  initialScale: 1,
  width: 'device-width',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={workSans.variable}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
