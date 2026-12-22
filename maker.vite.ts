import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Rebrands index.html and adds the page's security policy while building, so
 * Microsoft's index.html stays untouched and merges cleanly.
 */
const TITLE = 'Ontology Maker';
const DESCRIPTION = 'Turn a document into an ontology graph you can edit, using your own AI key.';

const AI_ORIGINS = [
  'https://api.anthropic.com',
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com',
  'https://openrouter.ai',
];
const PLAYGROUND_ORIGINS = [
  'https://github.com',
  'https://api.github.com',
  'https://api.fabric.microsoft.com',
];

/**
 * The file readers and what they depend on. The Playground's config would put
 * them in the bundle everyone downloads first; they should load on demand.
 */
const FILE_READERS = /node_modules\/(pdfjs-dist|mammoth|read-excel-file|fflate|saxen|unzipper-esm|worker-f|jszip|pako|bluebird|underscore|xmlbuilder|lop|option|dingbat-to-unicode|@xmldom|base64-js|path-is-absolute|argparse|sprintf-js)\//;

/** Character maps the PDF reader fetches when a PDF names one but doesn't include it. */
const CHARACTER_MAPS = join(import.meta.dirname, 'node_modules/pdfjs-dist/cmaps');
const CHARACTER_MAPS_PATH = 'maker/cmaps/';

/** Backends the Playground can be configured to use at build time. */
function configuredOrigins(env: NodeJS.ProcessEnv): string[] {
  return [env.VITE_API_BASE, env.VITE_GITHUB_OAUTH_BASE].flatMap((value) => {
    try {
      return value ? [new URL(value).origin] : [];
    } catch {
      return []; // A relative path is already covered by 'self'.
    }
  });
}

export function securityPolicy(env: NodeJS.ProcessEnv = process.env): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${[...AI_ORIGINS, ...PLAYGROUND_ORIGINS, ...configuredOrigins(env)].join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

function siteUrl(env: NodeJS.ProcessEnv, base: string): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/*$/, '/');
  return env.GITHUB_REPOSITORY_OWNER ? `https://${env.GITHUB_REPOSITORY_OWNER.toLowerCase()}.github.io${base}` : base;
}

export function brandHtml(html: string, { base, build, env = process.env }: { base: string; build: boolean; env?: NodeJS.ProcessEnv }): string {
  const url = siteUrl(env, base);
  const tags = [
    build ? `<meta http-equiv="Content-Security-Policy" content="${securityPolicy(env)}" />` : '',
    `<title>${TITLE}</title>`,
    `<link rel="icon" href="${base}maker/icon.svg" type="image/svg+xml" />`,
    `<meta name="description" content="${DESCRIPTION}" />`,
    '<meta name="theme-color" content="#2F3BB8" />',
    '<meta property="og:type" content="website" />',
    `<meta property="og:title" content="${TITLE}" />`,
    `<meta property="og:description" content="${DESCRIPTION}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${url}maker/og-image.png" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${TITLE}" />`,
    `<meta name="twitter:description" content="${DESCRIPTION}" />`,
    `<meta name="twitter:image" content="${url}maker/og-image.png" />`,
  ].filter(Boolean).join('\n    ');
  return html
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<link rel="icon"[^\n]*/, '')
    .replace(/\s*<meta (?:name|property)="(?:description|theme-color|og:[^"]*|twitter:[^"]*)"[^>]*>/g, '')
    // The policy only covers what comes after it, so these go first.
    .replace(/(<meta charset=[^>]*>)/i, `$1\n    ${tags}`);
}

export function ontologyMaker(): Plugin {
  let base = '/';
  let build = false;
  return {
    name: 'ontology-maker',
    config(config) {
      const output = config.build?.rollupOptions?.output;
      if (!output || Array.isArray(output) || typeof output.manualChunks !== 'function') return;
      const original = output.manualChunks;
      output.manualChunks = (id, meta) => (FILE_READERS.test(id) ? undefined : original(id, meta));
    },
    configResolved(config) {
      base = config.base;
      build = config.command === 'build';
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0];
        const map = join(CHARACTER_MAPS, basename(path));
        if (path !== `${base}${CHARACTER_MAPS_PATH}${basename(path)}` || !path.endsWith('.bcmap') || !existsSync(map)) return next();
        createReadStream(map).pipe(response);
      });
    },
    generateBundle() {
      for (const name of readdirSync(CHARACTER_MAPS)) {
        this.emitFile({ type: 'asset', fileName: CHARACTER_MAPS_PATH + name, source: readFileSync(join(CHARACTER_MAPS, name)) });
      }
    },
    transformIndexHtml: { order: 'pre', handler: (html) => brandHtml(html, { base, build }) },
  };
}
