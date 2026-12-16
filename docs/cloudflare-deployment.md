# Cloudflare Pages deployment

The web build and Chromium integration tests run in GitHub Actions. Cloudflare Pages hosts the verified static output using Git integration. The source repository can remain private. No GitHub Pages configuration is required.

## Recommended setup: Git integration

After a successful Web port CI push to `web-port`, the publish job creates or updates `cloudflare-deploy`, a generated branch containing only the deployable static site in `public/`. Do not edit this branch by hand.

In Cloudflare Workers & Pages, create a **Pages** project using Git integration (not a Worker or Direct Upload). Authorize access only to this repository and select:

- Repository: RabbitKawai/web-shapez-community-edition
- Production branch: cloudflare-deploy
- Framework preset: None
- Build command: exit 0
- Build output directory: public
- Root directory: leave blank
- Environment variable: SKIP_DEPENDENCY_INSTALL=1

Disable preview deployments of other branches in Settings > Build > Branch control. The generated branch does not need Node, Java, FFmpeg, or npm installation in Cloudflare. All of those are handled in GitHub Actions before the publish job runs.

The publish job currently runs only on pushes to web-port, before the web-port PR is merged. Change its source-branch condition to main when main becomes the production source branch. The branch push is non-forced and uses the workflow's scoped GITHUB_TOKEN. Verify that Cloudflare receives the first subsequent branch push; if it does not, investigate the Git integration or use a Cloudflare deploy hook.

## Distribution

The matching `shapez-ce-source` ZIP is archived in CI. Before making the site public, check rights for individual game assets and arrange corresponding source access for recipients under GPL. A private CI artifact alone does not satisfy public source distribution requirements.

## Fallback

A verified `shapez-ce-cloudflare` ZIP is still available for manual Direct Upload into a separate Pages project if desired.

References:
- https://developers.cloudflare.com/pages/get-started/git-integration/
- https://developers.cloudflare.com/pages/configuration/build-image/
- https://developers.cloudflare.com/pages/configuration/branch-build-controls/
