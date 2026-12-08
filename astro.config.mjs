import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import sanity from '@sanity/astro';

const { PUBLIC_SANITY_PROJECT_ID, PUBLIC_SANITY_DATASET } = loadEnv(
  process.env.NODE_ENV ?? 'development',
  process.cwd(),
  ''
);

export default defineConfig({
  integrations: [
    react(),
    sanity({
      projectId: PUBLIC_SANITY_PROJECT_ID || '1y7lg3um',
      dataset: PUBLIC_SANITY_DATASET || 'production',
      useCdn: false, // False for static builds
      apiVersion: '2025-01-01',
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  // Update this if the creative build is deployed to a different domain.
  site: 'https://portofolio-bayumutawakkil.vercel.app',
});
