// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// The docs site, built with Starlight and deployed to GitHub Pages by .github/workflows/docs.yml.
// The custom domain is set in the repo's Pages settings.
export default defineConfig({
  site: 'https://getshapeshift.app',
  integrations: [
    starlight({
      title: 'Shapeshift',
      logo: { src: './src/assets/icon.png' },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/stnrd/shapeshift' }],
      sidebar: [
        {
          label: 'Start here',
          items: ['guides/getting-started', 'guides/how-it-works', 'guides/projects', 'guides/export', 'guides/demo'],
        },
        {
          label: 'Reference',
          items: ['reference/host-options', 'reference/commands'],
        },
        {
          label: 'About',
          items: ['support', 'privacy'],
        },
      ],
    }),
  ],
});
