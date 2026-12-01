import tailwindcss from '@tailwindcss/postcss';
import vinext from 'vinext';
import { defineConfig } from 'vite';

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === 'seatbelt';

const workerConfig = {
  main: 'vinext/server/fetch-handler',
  // Pin the values @cloudflare/vite-plugin 1.37.1 produced (issue #16). Newer
  // plugin versions default to their own release date and emit source maps.
  compatibility_date: '2026-05-15',
  upload_source_maps: false,
  compatibility_flags: ['nodejs_compat'],
  // The D1 ID is not a secret (issue #20 Q34); the account ID stays in Actions.
  d1_databases: [
    {
      binding: 'DB',
      database_name: 'whenwemeet-db',
      database_id: 'dcff7023-4458-4814-b7a3-42581b6c0ade',
      migrations_dir: 'drizzle',
    },
  ],
  // Serve only the custom domain; keep *.workers.dev off (issue #20 Q14).
  routes: [{ pattern: 'whenmeet.net', custom_domain: true }],
  workers_dev: false,
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= 'false';
  process.env.WRANGLER_LOG_PATH ??= '.wrangler/logs';
  process.env.MINIFLARE_REGISTRY_PATH ??= '.wrangler/registry';

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import('@cloudflare/vite-plugin');

  return {
    css: { postcss: { plugins: [tailwindcss()] } },
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      vinext(),
      cloudflare({
        viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
        config: workerConfig,
      }),
    ],
  };
});
