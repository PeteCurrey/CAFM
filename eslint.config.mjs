import coreWebVitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

// eslint-config-next 16 exports flat-config arrays directly; the FlatCompat shim that
// earlier versions needed now throws on its circular plugin references.
const config = [
  {
    ignores: [
      '**/generated/**',
      '**/.next/**',
      '**/node_modules/**',
      '**/next-env.d.ts',
    ],
  },
  ...coreWebVitals,
  ...typescript,
  // The Next app is a workspace, not the repo root, so the Next plugin has to be told
  // where to look for app/ and pages/.
  { settings: { next: { rootDir: 'apps/web' } } },
];

export default config;
