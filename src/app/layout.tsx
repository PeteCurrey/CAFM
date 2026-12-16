import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'CAFM', template: '%s · CAFM' },
  description: 'Compliance-grade facilities management for UK FM contractors.',
};

export const viewport: Viewport = {
  themeColor: '#15181d',
  // The mobile app is used one-handed, in gloves. Allow zoom; never lock it.
  initialScale: 1,
  width: 'device-width',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
