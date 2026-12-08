import { html } from '../lib/html.mjs';
import { site } from '../data/site.mjs';
import { assembly } from './assembly.mjs';

export const assemblyPage = () => html`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>The Fused shield assembly | ${site.name}</title>
    <meta name="description" content="The Fused Protective Services shield, assembled as you scroll.">
    <meta name="theme-color" content="#050504">
    <meta name="robots" content="noindex">
    <link rel="icon" type="image/png" sizes="32x32" href="${site.icons.favicon}">
    <link rel="apple-touch-icon" sizes="180x180" href="${site.icons.appleTouch}">
    <link rel="stylesheet" href="css/site.css">
    <noscript><link rel="stylesheet" href="css/noscript.css"></noscript>
</head>
<body class="forge-page">
    <a href="#main" class="skip-link">Skip to main content</a>
    <a class="forge-home pill" href="/#quickRequest">← Back to services</a>
    <main id="main" tabindex="-1">
        <h1 class="sr-only">The Fused shield assembly</h1>
        <noscript>
            <img class="forge-still" src="${site.logo}" alt="Fused Protective Services gold shield" width="1000" height="1000">
        </noscript>
${assembly()}
    </main>
    <script type="module" src="js/logo-forge.js"></script>
</body>
</html>
`;