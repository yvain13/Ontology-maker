/**
 * Guards the few places where Ontology Maker hooks into Microsoft's files.
 * A failure after merging upstream means a hook was lost: see docs/ontology-maker.md.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { brandHtml } from '../../maker.vite';

const read = (path: string) => readFileSync(path, 'utf8');

describe('hooks into the Playground', () => {
  it('starts from MakerRoot', () => expect(read('src/main.tsx')).toContain('<MakerRoot />'));
  it('runs the build plugin', () => expect(read('vite.config.ts')).toContain('ontologyMaker()'));
  it('shows our name and attribution', () => {
    expect(read('src/components/Header.tsx')).toContain('<PlaygroundBrand');
    expect(read('src/components/AboutModal.tsx')).toContain('<Attribution />');
  });
  it('publishes from any repository', () =>
    expect(read('.github/workflows/deploy-ghpages.yml')).not.toContain('microsoft/Ontology-Playground'));
});

describe('index.html', () => {
  const env = { GITHUB_REPOSITORY_OWNER: 'Someone', VITE_API_BASE: 'https://api.example.com/x' };
  const html = brandHtml(read('index.html'), { base: '/ontology-maker/', build: true, env });
  const page = new DOMParser().parseFromString(html, 'text/html');

  it('replaces the name, icon and link preview', () => {
    expect(page.title).toBe('Ontology Maker');
    expect(html).not.toMatch(/Playground|microsoft\.github\.io/);
    for (const selector of ['title', 'link[rel=icon]', 'meta[name=description]', 'meta[property="og:image"]', 'meta[name="twitter:title"]']) {
      expect(page.querySelectorAll(selector)).toHaveLength(1);
    }
    expect(page.querySelector('meta[property="og:image"]')?.getAttribute('content')).toBe('https://someone.github.io/ontology-maker/maker/og-image.png');
  });

  it('limits connections to known services', () => {
    const policy = page.querySelector('meta[http-equiv]')?.getAttribute('content') ?? '';
    const connections = policy.split('; ').find((rule) => rule.startsWith('connect-src'));
    expect(connections).toBe("connect-src 'self' https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com https://openrouter.ai https://github.com https://api.github.com https://api.fabric.microsoft.com https://api.example.com");
  });
});
