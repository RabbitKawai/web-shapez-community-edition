# Cloudflare Workers deployment

Production: https://shapez.anaxi.workers.dev

GitHub Actions builds and tests the web edition on pushes to `web-port`. The publish job updates `cloudflare-deploy` with verified static assets in `public/` and the canonical Wrangler configuration. Do not edit the generated branch manually.

## Workers Builds configuration

- Worker: shapez
- Repository: RabbitKawai/web-shapez-community-edition
- Production branch: cloudflare-deploy
- Root directory: /
- Build command: test -f public/index.html
- Deploy command: npx wrangler deploy --name shapez
- Build environment variable: SKIP_DEPENDENCY_INSTALL=1

The old shapez-ce-web Worker and its trigger were retired after save migration. Do not re-create it. GitHub Actions is the only game build stage; Cloudflare deploys the verified static output.

The source branch remains web-port until the PR is merged. Change the publish job condition if main becomes the production source branch.

## Distribution

The matching shapez-ce-source archive is generated in CI. Check rights for individual assets and arrange corresponding source access for recipients under GPL. A private CI artifact alone does not satisfy public source distribution requirements.
