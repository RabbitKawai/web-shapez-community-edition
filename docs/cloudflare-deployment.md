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

### Release evidence

The inspected bfe74a26 deployment tree contains public/LICENSE and public/BUILD_COMMIT.txt. No matching source archive was found in that tree. The repository is private. Before claiming public source availability, verify anonymous download of the matching source, build scripts and notices from a link visible to players. Record the URL and source SHA alongside the release. Review [GPLv3 section 6(d)](https://gcc.gnu.org/onlinedocs/libstdc++/manual/appendix_gpl.html) and document separate permissions for artwork, fonts and music. Do not change repository visibility or publish a private archive as part of this check.
