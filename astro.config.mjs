// @ts-check
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { defineConfig } from 'astro/config';

import vercel from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';

import icon from 'astro-icon';
import react from '@astrojs/react';

// Share Astro's HTTP and HMR handlers without binding to every LAN interface.
const tailnet = networkInterfaces().tailscale0?.find(
  (ip) => ip.family === 'IPv4',
)?.address;
export default defineConfig({
  adapter: vercel({ maxDuration: 60 }),
  integrations: [
    icon(),
    react(),
    {
      name: 'local-icloud',
      hooks: {
        'astro:config:setup'({ command, injectRoute }) {
          if (command !== 'dev') return;
          injectRoute({
            pattern: '/admin/experimental-icloud-transfer',
            entrypoint: './src/icloud/index.astro',
          });
          injectRoute({
            pattern: '/api/admin/icloud',
            entrypoint: './src/icloud/api.ts',
          });
        },
      },
    },
  ],
  vite: {
    server: {
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key}',
          '**/.git/**',
          '**/.local-media/**',
        ],
      },
    },
    plugins: [
      tailwindcss(),
      {
        // Avoid flashing fallback text when Astro reloads Markdown in development.
        name: 'dev-font-display',
        apply: 'serve',
        enforce: 'pre',
        transform(css, id) {
          if (!id.includes('/@fontsource/inter/') || !id.endsWith('.css'))
            return;
          return css.replaceAll('font-display: swap', 'font-display: block');
        },
      },
      {
        name: 'tailnet-dev',
        configureServer({ httpServer, middlewares }) {
          middlewares.use((request, _, next) => {
            delete request.headers['x-tailnet-dev'];
            const { localAddress, localPort } = request.socket;
            if (
              tailnet &&
              localAddress === tailnet &&
              request.headers.host === `${tailnet}:${localPort}`
            ) {
              request.headers['x-tailnet-dev'] = '1';
            }
            next();
          });
          if (!httpServer || !tailnet) return;
          const listener = createServer((socket) =>
            httpServer.emit('connection', socket),
          );
          listener.on('error', (error) =>
            console.warn('Tailnet preview unavailable:', error.message),
          );
          httpServer.once('listening', () => {
            const address = httpServer.address();
            if (
              !address ||
              typeof address === 'string' ||
              !['127.0.0.1', '::1'].includes(address.address)
            )
              return;
            listener.listen(address.port, tailnet);
          });
          httpServer.once('close', () => listener.close());
        },
      },
    ],
    ssr: {
      noExternal: [
        '@phosphor-icons/react',
        '@simplewebauthn/server',
        /^@peculiar\//,
        'tslib',
        'asn1js',
        'pvtsutils',
        'pvutils',
      ],
    },
  },
  compressHTML: true,
});
