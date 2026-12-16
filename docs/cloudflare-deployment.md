# Cloudflare Pages deployment

The web build and Chromium integration tests run in GitHub Actions. Cloudflare Pages hosts the already-built static files. No GitHub Pages configuration is required.

1. Download the `shapez-ce-cloudflare` ZIP artifact from a successful **Web port CI** run.
2. In Cloudflare's Workers & Pages dashboard, create a Pages project using Direct Upload (not Git integration).
3. Upload the ZIP or extracted directory with `index.html` at its root.
4. Deploy and manage subsequent versions, rollbacks, and custom domains in the Cloudflare dashboard. For later versions use Create deployment and upload the new verified artifact.
5. Keep the corresponding `shapez-ce-source` artifact. Before public distribution, check the rights to redistribute individual assets and arrange access to corresponding source under the GPL, independently of the private GitHub repository. A private CI artifact alone is not sufficient for public recipients.

The CI checks the dashboard upload count and per-file size before creating the deployment artifact. It does not publish any site automatically or change repository visibility.

References:
- https://developers.cloudflare.com/pages/get-started/direct-upload/
- https://developers.cloudflare.com/pages/platform/limits/
- https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/
