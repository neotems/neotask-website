# Developer Product Website Template

A clean, responsive Docusaurus template for open-source components and developer products.

## Included

- Product-focused landing page with product cards and a simple architecture overview
- Documentation site with a compact sidebar and readable Markdown layout
- Light and dark themes, including system preference support
- Simplified Chinese and English locale switching
- Responsive desktop and mobile layouts
- GitHub Pages deployment workflow
- Starter docs in both locales

## Requirements

- Node.js 18+
- npm

## Run locally

```bash
npm install
npm start
```

The default locale is English. Use the locale switcher in the navbar to switch to Simplified Chinese.

## Build

```bash
npm run build
```

## Customize before publishing

1. Update `title`, `url`, `baseUrl`, `organizationName`, and `projectName` in `docusaurus.config.ts`.
2. Replace `Your Product` and the sample copy in `src/pages/index.tsx`.
3. Update product cards in the `products` array in `src/pages/index.tsx`.
4. Replace the GitHub links and edit URLs.
5. Replace the sample documentation in `docs/` and `i18n/zh-Hans/`.
6. Add your real logo and favicon under `static/img/`.

## GitHub Pages setup

In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

For a project site hosted at `https://ORG.github.io/REPO/`, set:

```ts
url: 'https://ORG.github.io',
baseUrl: '/REPO/',
```

For a custom domain such as `docs.example.com`, set:

```ts
url: 'https://docs.example.com',
baseUrl: '/',
```

Add the custom domain in GitHub Pages settings and configure the corresponding DNS records.

## Documentation ownership recommendation

Keep normative specifications, schemas, API source definitions, and development instructions in the component's own repository. Use this website repository for the public product narrative, getting-started guides, cross-component guides, and curated documentation. Link or sync source documentation rather than maintaining duplicate specifications.

## Notes

- The template uses Docusaurus classic preset.
- Search UI is included in the navbar configuration; to enable full-text search, add a search provider such as Algolia DocSearch or a compatible local search plugin.
- The sample product names and links are placeholders.





## License

This project is licensed under the
Creative Commons Attribution 4.0 International License (CC BY 4.0).

You are free to share and adapt this project for any purpose,
including commercial use, provided that appropriate attribution
is given.

See the [LICENSE](LICENSE) file or
https://creativecommons.org/licenses/by/4.0/
for the full license terms.
