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

### Follow-up on 2026-12-18

The anonymous production SHA is still bfe74a26b73b56b04efff27345717acc61ccb107. Its served LICENSE matches the checked-in license and the entry HTML has no source-download link. The matching deployment tree contains the license and commit marker, with no source archive.

The repository history traces the music, sound effects, sprites, UI and background video to upstream CE. The only change under `res/` and `res_raw/` relative to desktop reference fb1717a6 is the addition of Barlow-OFL.txt. Upstream [CE](https://github.com/tobspr-games/shapez-community-edition) declares GPL licensing for the project and the original [shapez source tree](https://github.com/tobspr-games/shapez.io/tree/master/res_raw/sounds) includes music and sound effects. Asset-specific permission evidence is still needed for the audio, video, artwork and third-party logos. A release review should record the work, rights holder, applicable grant, scope and required attribution for each asset group. Obtain any outstanding permissions before publishing the reviewed archive or new build.

The composer’s [official soundtrack listing](https://peppsen.bandcamp.com/album/shapez-io-original-game-soundtrack) reserves all rights. The [Steam soundtrack](https://store.steampowered.com/app/1573840/shapezio_Soundtrack/) identifies Peppsen (Petter Sumelius) as the writer and producer. The upstream [contributor agreement](https://github.com/tobspr-games/shapez.io/blob/master/CONTRIBUTING.md) describes rights for covered contributions. The scope of the soundtrack's original game license and its applicability to this modified web build and corresponding-source archive remain unconfirmed. Obtain written clarification from the relevant rights holders and confirm any applicable attribution or redistribution conditions. The user deferred the soundtrack permission check and requested a separate public-release approval after rights review.

The root lockfile has the following direct and transitive production dependencies. The listed license texts can be copied from their installed package directories when preparing a reviewed artifact. The actual emitted modules and their notices need to be matched in the next release build because production minification strips comments.

| Package | Version | Declared license |
| --- | --- | --- |
| @msgpack/msgpack | 3.1.2 | ISC |
| ajv | 6.12.6 | MIT |
| debounce-promise | 3.1.2 | MIT |
| howler | 2.2.3 | MIT |
| semver | 7.8.0 | ISC |
| fast-deep-equal | 3.1.3 | MIT |
| fast-json-stable-stringify | 2.1.0 | MIT |
| json-schema-traverse | 0.4.1 | MIT |
| uri-js | 4.4.1 | BSD-2-Clause |
| punycode | 2.1.1 | MIT |

For the reviewed source-distribution approach, associate an anonymous source URL with each served build SHA, provide the corresponding source and build inputs, include applicable notices, and verify a clean download and build before release. The existing private archive may be used for internal checks. A version-specific source archive on approved hosting or an authorized public source repository are possible publication approaches. The choice and access changes need separate approval. See the [GPLv3 text](https://github.com/tobspr-games/shapez.io/blob/master/LICENSE), including sections 1 and 6.
