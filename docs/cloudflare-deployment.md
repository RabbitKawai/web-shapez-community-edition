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

### Public checks on 2026-12-17

An unauthenticated request to [BUILD_COMMIT.txt](https://shapez.anaxi.workers.dev/BUILD_COMMIT.txt) returned bfe74a26b73b56b04efff27345717acc61ccb107. The [served license](https://shapez.anaxi.workers.dev/LICENSE) matched the repository LICENSE byte for byte. The entry HTML had no matching archive link. The About screen references upstream shapez.io. Neither that upstream link nor the inspected deployment tree establishes anonymous access to the modified source. Keep publication pending until a reviewed, version-specific source download can be offered to users. Check it without GitHub credentials and retain it for each served version.

The bundled GameFont.woff2 identifies Barlow Regular 1.101 and the Barlow Project Authors, copyright 2017. Its metadata specifies SIL OFL 1.1. The matching [Google Fonts notice](https://github.com/google/fonts/blob/main/ofl/barlow/OFL.txt) is included as res/Barlow-OFL.txt in new builds. The About credits identify Tobias Springer and soundtrack artist Peppsen. Retain these credits. No separate redistribution grant for the soundtrack, sound effects or artwork was established by this check. Verify their provenance and the license notices for bundled dependencies before release.
