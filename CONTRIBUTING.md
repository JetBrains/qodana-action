# Contributing

By participating in this project, you agree to abide by our [Code of conduct](.github/CODE_OF_CONDUCT.md).

## Set up your machine

- Qodana Scan GitHub Action and Qodana for Azure are written in [TypeScript](https://www.typescriptlang.org). 
- CircleCI Orb is written in YAML (but uses CLI under the hood similar way Qodana for Azure does).
- Qodana for Gradle plugin is written in [Kotlin](https://kotlinlang.org).

Prerequisites:

- [Node.js](https://nodejs.org/) (the version is specified in [.node-version](.node-version))
- Java 11

Other things you might need to develop:

- [IntelliJ IDEA](https://www.jetbrains.com/idea/) (it's [free for open-source development](https://www.jetbrains.com/community/opensource/))

Clone the repository anywhere:

```sh
git clone git@github.com:JetBrains/qodana-action.git
```

We recommend setting a minimum release age for npm packages globally to protect against supply chain attacks (see [axios incident](https://socket.dev/blog/axios-npm-package-compromised)):

```sh
echo "min-release-age=7" >> ~/.npmrc
```

Install all dependencies:

```sh
npm install
```

The TypeScript code lives in npm workspaces: `common` (the `@qodana/ci-common` package shared by the others),
`scan` (GitHub action), `vsts` (Azure extension), `gitlab` (the script of the GitLab CI component) and
`gitlab-component` (the GitLab CI component and its publisher).
`tsc` only type-checks the code; [esbuild](https://esbuild.github.io/) bundles the sources of each extension into a single file.

Run from the repository root:

```sh
npm run typecheck   # type-check all workspaces, tests included
npm run lint        # format with Prettier and lint with ESLint
npm run test        # run the tests of all workspaces
npm run package     # bundle scan/dist, vsts/QodanaScan, gitlab/dist and gitlab-component/dist
npm run all         # all of the above
```

### Azure extension

Update the version – edit the following artifacts:

- [ ] [vsts/vss-extension.json](vsts/vss-extension.json)
- [ ] [vsts/vss-extension.dev.json](vsts/vss-extension.dev.json)
- [ ] [vsts/QodanaScan/task.json](vsts/QodanaScan/task.json)

If you forget to do this, repository tests will fail.

Test extension packing:

```sh
npm run -w vsts azure-dev
```

Also, if you change [vsts/vss-extension.dev.json](vsts/vss-extension.dev.json), release job will automatically publish the test version of an extension. 

### CircleCI orb

`cd` into the project directory:

```sh
cd src
```

There are no tests to check or run locally, so just push your changes to the pull request, they will be run on CircleCI automatically.

### GitLab CI component

The component published at [gitlab.com/qodana/qodana](https://gitlab.com/qodana/qodana) is developed here:

- [gitlab/](gitlab) (workspace `gitlab`) is the script the component downloads and runs
  (`gitlab/dist/qodana-gitlab.js`).
- [gitlab-component/](gitlab-component) (workspace `gitlab-component`) is the component and its publisher, independent
  of the script's code:
  - [component/](gitlab-component/component) is the full content of the GitLab project. The project is pure output:
    every publish replaces its whole tree, so never edit it on GitLab.
  - [src/](gitlab-component/src) renders and publishes the component. It is bundled into the committed
    `gitlab-component/dist/publish-component.js`, so the publishing jobs need no `npm ci`. The decisions
    (placeholder values, which tags to push) are in [publish.ts](gitlab-component/src/publish.ts).

Files in `gitlab-component/component/` contain `{{NAME}}` placeholders, filled in on publishing:

| Placeholder         | Published to `main`                                         | Published as a release `vX.Y.Z`     | Published to `dev/<branch>`        |
|---------------------|-------------------------------------------------------------|-------------------------------------|------------------------------------|
| `{{SCRIPT_URL}}`    | `qodana-gitlab.js` at the last commit that changed it       | `qodana-gitlab.js` at the tag       | `qodana-gitlab.js` at the head     |
| `{{SCRIPT_SHA256}}` | its SHA-256, verified by the component before running it    | the same                            | the same                           |
| `{{SCRIPT_REF}}`    | `main`, for a link to the script on GitHub                  | the tag `vX.Y.Z`, for the same link | the head commit, for the same link |
| `{{CACHE_PREFIX}}`  | `main`                                                      | `X.Y`                               | `dev`                              |
| `{{VERSION}}`       | `version` in [common/cli.json](common/cli.json)             | `X.Y.Z` from the tag                | as for `main`                      |
| `{{MINOR_VERSION}}` | `X.Y` of `{{VERSION}}`                                      | `X.Y`                               | as for `main`                      |

Rendering is strict: a placeholder without a value, a value no file uses, or braces left after rendering fail the
publishing job and the tests. A new placeholder needs a value in
`componentValues` in [publish.ts](gitlab-component/src/publish.ts). Versions in `gitlab-component/component/` must
come from placeholders: the CLI update (`common/update-cli.js`) does not touch `gitlab-component/`.

A pull request that changes `gitlab/` or `gitlab-component/` cannot be merged until its author ticks the **Required** item of the pull
request template, confirming that the component inputs, the default configuration and the docs are up to date
(the `gitlab-checklist` check; pull requests opened by bots are exempt). To pass the check, edit the pull request
description.

#### Publishing

- **`main`**: every push to `main` that changes `gitlab-component/component/`, `gitlab-component/dist/` or
  `gitlab/dist/` runs
  [`GitLab component: main`](.github/workflows/gitlab-main.yml), which renders the current head of `main` and pushes it
  to `main` of the GitLab project. Every run publishes the latest state in the main branch to avoid publishing outdated
  script.
- **Release**: the `gitlab` job of [`Release`](.github/workflows/release.yml) renders the tagged commit and pushes the
  tags `vX.Y.Z` and `vX.Y` to the GitLab project in one atomic push. `vX.Y.Z` is never overwritten: a rerun with the
  same content does nothing, different content fails. `vX.Y` moves to every new release. A patch older than an
  already published one of its line fails.
- **Dev**: the `gitlab-dev-release` job of [`node`](.github/workflows/node.yml) renders the head of every branch
  it runs for and force-pushes it to `dev/<branch>` of the separate project
  [qodana/qodana-dev](https://gitlab.com/qodana/qodana-dev), on top of its `main`. Pull requests from forks and
  runs triggered by GitHub App bots such as Dependabot are skipped. To test the component of a branch, include
  `component: $CI_SERVER_FQDN/qodana/qodana-dev/qodana-gitlab-ci@dev/<branch>`. Branches of closed pull requests
  are not deleted. The dev project is separate because a pull request runs its own code with the deploy key, and a
  write key to qodana/qodana could move its unprotected `vX.Y` tags.

#### Access to the GitLab project

The jobs push over SSH with a deploy key of the GitLab project:

- the private key is the `GITLAB_DEPLOY_KEY` secret of the `gitlab-component` environment of this repository,
  whose deployment rules allow only `main` and `v*` tags;
- the deploy key (with write access) is created and can be obtained or replaced by an administrator of the
  [qodana](https://gitlab.com/qodana) group on GitLab;
- a deploy key is bound to the account that created it: GitLab rejects it if the account is blocked, and pushes to
  the protected `main` and `v*.*.*` tags fail if the account is no longer a member of the project.
  Replace the key before removing its creator from the group.

The `gitlab-dev-release` job pushes to qodana/qodana-dev the same way, with its own deploy key in the
`GITLAB_DEPLOY_KEY` secret of the `gitlab-dev` environment, whose deployment rules must allow all branches.

Protection rules of the GitLab project:

- branch `main`: allowed to push — the deploy key only;
- tags `v*.*.*`: allowed to create — the deploy key. The moving `vX.Y` tags stay unprotected, as GitLab never
  updates a protected tag.

Releases before this automation were made by hand, each as a tag and a branch of the same name `vX.Y`. The branches
are kept as history.

### Gradle plugin

#### Build

Execute Gradle task `publishToMavenLocal` to build Gradle Qodana Plugin and publish it into local Maven repository.
By default, plugin will be published into `~/.mvn/org/jetbrains/qodana/` directory.

#### Apply

Add Maven local repository into available repositories in your Gradle project.
For this you need to add following lines at the beginning of `settings.gradle[.kts]` file:

```groovy
pluginManagement {
    repositories {
        mavenLocal()
        gradlePluginPortal()
    }
}
```

Apply Gradle Qodana Plugin with snapshot version in Gradle configuration file and mount the Maven Local directory:

- Groovy – `build.gradle`

  ```groovy
  plugins {
      id "org.jetbrains.qodana" version "2026.3.1-SNAPSHOT"
  }
  
  qodana {
  }
  ```

- Kotlin DSL – `build.gradle.kts`

  ```kotlin
  plugins {
      id("org.jetbrains.qodana") version "2026.3.1-SNAPSHOT"
  }

  qodana {
  }
  ```

## Create a commit

Commit messages should be well formatted, and to make that "standardized", we are using Gitmoji.

You can follow the documentation on
[their website](https://gitmoji.dev).


## Submit a pull request

Push your branch to your `qodana-action` fork and open a pull request against the
main branch.

## Release a new version

Because every extension depends on CLI,
extensions follow the [CLI versioning](https://github.com/JetBrains/qodana-cli/releases) scheme.
When a new CLI release is published, a pull request with the update is automatically created in this repository
([example](https://github.com/JetBrains/qodana-action/pull/293))

If you are a core maintainer and want to release a new version, all you need (after merging a PR with the latest CLI) is to run the following command:

```shell
git tag -a vX.X.X -m "vX.X.X" && git push origin vX.X.X
```

And [our GitHub Actions job `Release`](https://github.com/JetBrains/qodana-action/actions/workflows/release.yml) will do the rest.
There's **no need to cherry-pick** any commits to any branch in the repository as it shall be done automatically (e.g., v2026.3.1 release would trigger v2026.3 branch update).

Note that Gradle, GitHub action, CircleCI orb, Azure extension and GitLab CI component are always released together. 
The release will be published to:

- [GitHub Marketplace](https://github.com/marketplace/actions/qodana-scan)
- [Azure DevOps Marketplace](https://marketplace.visualstudio.com/items?itemName=JetBrains.qodana)
- [CircleCI Orb Registry](https://circleci.com/developer/orbs/orb/jetbrains/qodana)
- [Gradle Plugin Portal](https://plugins.gradle.org/plugin/org.jetbrains.qodana)
- [GitLab](https://gitlab.com/qodana/qodana) (see [GitLab CI component](#gitlab-ci-component))
- [Space Packages JAR](https://jetbrains.team/p/sa/packages/maven/maven-public/org.jetbrains.qodana/cli) (so an update for other extensions can be handled by `dependabot`, [an example](https://github.com/JetBrains/qodana-teamcity/pull/1))
