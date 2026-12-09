import { build, preview } from 'vite';

// Serve the same local assets and PDF worker used by the production build.
let server;
const options = process.argv.slice(2);
const portFlag = options.indexOf('--port');
const port = Number(portFlag >= 0 ? options[portFlag + 1] : 5173);
const watcher = await build({
  configLoader: 'native',
  build: { watch: { exclude: ['node_modules/**', 'dist/**'] } },
});
watcher.on('event', async (event) => {
  if (event.code === 'ERROR') console.error(event.error);
  if (event.code === 'END' && !server) {
    server = await preview({ configLoader: 'native', preview: { host: '127.0.0.1', port, strictPort: options.includes('--strictPort') } });
    server.printUrls();
  }
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    await watcher.close();
    if (server) await server.close();
    process.exit(0);
  });
}
