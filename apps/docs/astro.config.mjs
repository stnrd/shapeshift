// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// The docs site, built with Starlight. The domain isn't ours yet: when it is, add public/CNAME.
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
          items: ['guides/getting-started', 'guides/how-it-works'],
        },
      ],
    }),
  ],
});
