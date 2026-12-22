# Ontology Maker

Ontology Maker is a fork of Microsoft's [Ontology Playground](https://github.com/microsoft/Ontology-Playground).
It adds one page, `#/create`, that turns a document into a graph and opens it in
the Playground's designer. Everything Microsoft ships is still here and unchanged:
the catalogue, lessons, quests, designer and import/export.

## How it works

1. The user connects Claude, OpenAI, Gemini or OpenRouter with their own key.
2. The browser reads one PDF, Word, Excel, CSV or text file.
3. After the user agrees, the text goes straight to that AI, which replies with JSON.
4. `lib/normalize.ts` fixes the reply to follow the Playground's rules, and drops
   any quoted source that isn't really in the document.
5. The user reviews the draft. Plain code writes the RDF, using the Playground's
   own serializer, and `openFromRdf` loads it as an editable draft.

The key and the document are only ever in memory. `maker.vite.ts` adds a content
security policy that limits connections to the four AI providers and the services
the Playground already uses.

| Address | Shows |
| --- | --- |
| No address after the site's URL, or `#/create` | The create page, or the review page once there is a draft |
| `#/` and everything else | The Playground, as Microsoft wrote it |

## Where our code is

| Path | Contents |
| --- | --- |
| `src/maker/` | The pages, state, file readers, AI connectors and designer bridge |
| `maker.vite.ts` | Name, icon, link preview and security policy, applied while building |
| `public/maker/` | Icon and link-preview image |
| `tests/maker/`, `playwright.maker.config.ts` | Browser tests |
| `.github/workflows/ontology-maker.yml` | Runs the browser tests |
| `.gitleaksignore` | Known false alarms for the secret scan |

These are the only Microsoft files we changed. Keep it that way: put new work in
the folders above.

| File | Change |
| --- | --- |
| `src/main.tsx` | Renders `MakerRoot`, which wraps `App` |
| `src/components/Header.tsx` | The logo block is now `<PlaygroundBrand>` |
| `src/components/AboutModal.tsx` | One line with the attribution |
| `vite.config.ts` | Adds the `ontologyMaker()` plugin |
| `package.json`, `package-lock.json` | Four dependencies, the `test:maker` script, and a newer Playwright that runs on GitHub's Ubuntu 26.04 |
| `.github/workflows/deploy-ghpages.yml` | No longer limited to Microsoft's repository |
| `tests/performance/rdf-preservation.spec.ts` | Opens `/#/`, because `/` is now the create page |
| `README.md` | A short introduction at the top |

## Getting Microsoft's updates

One-time setup:

```bash
git remote add upstream https://github.com/microsoft/Ontology-Playground.git
```

For each update, merge on a branch. Don't squash that merge or rebase it, or Git
will ask about the same conflicts again next time.

```bash
git fetch upstream
git switch -c chore/upstream-update main
git merge upstream/main
```

If there are conflicts, they will be in the files listed above. Take Microsoft's
version and put our small change back. For `package-lock.json`, take theirs and
rebuild it:

```bash
git checkout --theirs package-lock.json
npm install --ignore-scripts
```

Then check it:

```bash
npm test
npm run build
npm run test:maker
```

`src/maker/fork.test.ts` fails if a merge lost one of our hooks. GitHub's
**Sync fork** button also works when there are no conflicts.

## Publishing

In the repository's settings, open **Pages** and set **Source** to **GitHub Actions**.
Every push to `main` then publishes to `https://<owner>.github.io/<repository>/`.
To use another address, set the `SITE_URL` environment variable in the build step so link previews
point to it.

Microsoft's Azure workflow also runs in forks and fails without an Azure token.
Turn it off under **Actions**, rather than editing the file.

## Before announcing it

These need real keys and the published site, so automated tests can't cover them:

- Connect each of the four providers and create an ontology. Leave out any that the browser blocks.
- Check that the security policy lets each one through.

## Known limits

- One file at a time, up to 10 MB, 50 PDF pages, 10 sheets and 150,000 characters.
- Scans aren't read.
- Token counts are estimates.
