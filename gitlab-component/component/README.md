# Qodana Scan [<img src="https://api.producthunt.com/widgets/embed-image/v1/top-post-badge.svg?post_id=304841&theme=dark&period=daily" alt="" align="right" width="190" height="41">](https://www.producthunt.com/posts/jetbrains-qodana)

[![official JetBrains project](https://jb.gg/badges/official.svg)][jb:confluence-on-gh]
[![GitHub Discussions](https://img.shields.io/github/discussions/jetbrains/qodana)][jb:discussions]
[![Twitter Follow](https://img.shields.io/badge/follow-%40Qodana-1DA1F2?logo=twitter&style=social)][jb:twitter]

**Qodana** is a code quality monitoring tool that identifies and suggests fixes for bugs, security vulnerabilities,
duplications, and imperfections.

**Table of Contents**

<!-- toc -->

- Qodana Scan
    - [Usage](#usage)
    - [Configuration](#configuration)
- [Issue Tracker](#issue-tracker)

<!-- tocstop -->
[//]: # (title: GitHub Actions)

## Usage

The [Qodana Scan Gitlab Pipeline](https://gitlab.com/qodana/qodana)
allows you to run Qodana on a Gitlab repository.

<anchor name="basic-configuration"></anchor>

### Basic configuration

To configure Qodana Scan, save the `.qodana-scan-ci.yml` file containing the pipeline configuration into `templates` directory inside repository:

```yaml
include:
  - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
    inputs:
      image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
```

And include template by editing your `.gitlab-ci.yml`:

```yaml
include: 'templates/.qodana-scan-ci.yml'
```

`@v{{MINOR_VERSION}}` always points to the latest `{{MINOR_VERSION}}.x` patch release. To pin an exact release, use
`@v{{VERSION}}`.

Note that if you are using a self-hosted version of Gitlab, you will need to
[mirror the component](https://docs.gitlab.com/ci/components/#use-a-gitlabcom-component-on-gitlab-self-managed).
Pin an exact release such as `@v{{VERSION}}` in a mirror: a mirror may stop updating when a mirrored tag
like `v{{MINOR_VERSION}}` is moved to a new patch release.

The job downloads the Qodana script from the
[qodana-action](https://github.com/JetBrains/qodana-action) repository at a fixed commit and verifies it against
the SHA-256 checksum written into the component before running it.

You will need to add two CI/CD variables to your pipelines:

1. `QODANA_TOKEN` - [project token](https://www.jetbrains.com/help/qodana/project-token.html) required for paid linter.
   You can get it in the [Qodana Cloud](https://www.jetbrains.com/help/qodana/cloud-projects.html#cloud-manage-projects).
2. `QODANA_GITLAB_TOKEN` - [personal access token](https://docs.gitlab.com/user/profile/personal_access_tokens/)
or [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/)
required for features such as summary report as a comment in merge requests and quick-fixes.
We recommend using the latter: the holder of personal access token will be shown as an author for all Qodana actions.

To add the environmental variables to your pipeline you can create the
   [encrypted secret](https://docs.gitlab.com/ci/variables/#define-a-cicd-variable-in-the-ui)
   using Gitlab UI, and store associated value.

Using this pipeline, Qodana will run on the main branch, release branches, and on the merge requests coming to your
repository.
Here are the predefined rules for triggering a job:

```yaml
rules:
   # GIT_DEPTH: 0 is required for checkout in case Qodana works in merge request mode
   # (reports issues that appeared only in that merge request)
   - if: $CI_PIPELINE_SOURCE == "merge_request_event" && $QODANA_MR_MODE == "true"
     variables:
        GIT_DEPTH: 0
   # run analysis in case of merge request
   - if: $CI_PIPELINE_SOURCE == "merge_request_event"
   # restrict branch analysis only to main/master and release branches
   - if: $CI_COMMIT_BRANCH =~ /^releases/ || $CI_COMMIT_BRANCH == "master" || $CI_COMMIT_BRANCH == "main"
     # mr-mode does not make any sense for branch analysis
     variables:
        QODANA_MR_MODE: false
```

### Apply quick-fixes

To make Qodana automatically fix found issues and push the changes to your repository,
you need to
1. Choose what kind of fixes to apply
    - [Specify `fixesStrategy` in the `qodana.yaml` file in your repository root](https://www.jetbrains.com/help/qodana/qodana-yaml.html)
    - Or set the input `args` property with the quick-fix strategy to use: `--apply-fixes` or `--cleanup`
2. Set `push-fixes` input property to
    - `merge-request`: create a new branch with fixes and create a merge request to the original branch
    - or `branch`: push fixes to the original branch.
3. Make sure that the personal access token you provided gives `api` and `write_repository` permissions

Example configuration:

```yaml
include:
   - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
     inputs:
        image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
        push-fixes: merge-request
        args: --apply-fixes
```

> **Note**
> Qodana could automatically modify not only the code, but also the configuration in `.idea`: if you do not wish to push these changes, add `.idea` to your `.gitignore` file.


### Merge request quality gate

You can enforce Gitlab to block the merge of merge requests if the Qodana quality gate has failed. To do it, specify
a `--fail-threshold` argument in `args` input property:

```yaml
include:
   - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
     inputs:
        image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
        args: --fail-threshold <number-of-accepted-problems>
```

<anchor name="quality-gate-and-baseline"></anchor>

### Quality gate and baseline

You can combine the [quality gate](https://www.jetbrains.com/help/qodana/quality-gate.html) and [baseline](https://www.jetbrains.com/help/qodana/qodana-baseline.html) features to manage your
technical debt, report only new problems, and block merge requests that contain too many problems.

Follow these steps to establish a baseline for your project:

1. Run Qodana [locally](https://www.jetbrains.com/help/qodana/getting-started.html#Analyze+a+project+locally) over your project:

```shell
cd project
qodana scan --show-report
```

2. Open your report at `http://localhost:8080/`, [add detected problems](https://www.jetbrains.com/help/qodana/ui-overview.html#Technical+debt) to the baseline,
   and download the `qodana.sarif.json` file.

3. Upload the `qodana.sarif.json` file to your project root folder on Gitlab.

4. Append `--baseline qodana.sarif.json` argument to the Qodana Scan component configuration `args` parameter in the `.qodana-scan-ci.yml` file:

```yaml
include:
   - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
     inputs:
        image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
        args: --baseline qodana.sarif.json
```

If you want to update the baseline, you need to repeat these steps once again.

Starting from this, Gitlab will recognize only the problems that were added to the baseline as new.

To establish a quality gate additionally to the baseline, you need to specify both `--baseline` and `--fail-threshold`:

```yaml
include:
   - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
     inputs:
        image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
        args: --baseline qodana.sarif.json --fail-threshold <number-of-accepted-problems>
```

Based on this, you will be able to detect only new problems in merge requests that fall beyond the baseline. At the same
time, merge requests with **new** problems exceeding the `fail-threshold` limit will be blocked, and the workflow will fail.

# Monorepo example

If you have a monorepo project to configure Qodana to run on each project separately, you need to use `job-name` argument.
Presuming that you have the following project structure:

```plaintext
project-root/
├── backend/
├── frontend/
├── templates/
│   ├── .qodana-backend-ci.yml
│   └── .qodana-frontend-ci.yml
├── qodana-backend.yaml
├── qodana-frontend.yaml
└── gitlab-ci.yaml
```

`gitlab-ci.yaml`:
```yaml
include:
  - 'templates/.qodana-backend-ci.yml'
  - 'templates/.qodana-frontend-ci.yml'
```
`.qodana-backend-ci.yml`:
```yaml
include:
  - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
    inputs:
      image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
      job-name: qodana-backend
      args: --source-directory backend --config qodana-backend.yaml
      artifact-name: qodana-backend
```
`.qodana-frontend-ci.yml`:
```yaml
include:
  - component: $CI_SERVER_FQDN/qodana/qodana/qodana-gitlab-ci@v{{MINOR_VERSION}}
    inputs:
      image: jetbrains/qodana-<linter>:{{MINOR_VERSION}}
      job-name: qodana-frontend
      args: --source-directory frontend --config qodana-frontend.yaml
      artifact-name: qodana-frontend

```

## Configuration

| Name                  | Description                                                                                                       | Default Value                     |
|-----------------------|-------------------------------------------------------------------------------------------------------------------|-----------------------------------|
| `stage`               | CI stage on which qodana task should be executed                                                                  | `test`                            |
| `job-name`            | A Qodana job name. Could be used to customize appearance or to run several Qodana jobs in the same pipeline       | `qodana`                          |
| `args`                | Additional [Qodana CLI `scan` command](https://github.com/jetbrains/qodana-cli#scan) arguments.  Optional.        | -                                 |
| `results-dir`         | Directory to store the analysis results relative to project root directory. Optional.                             | `.qodana/results`                 |
| `upload-result`       | Upload Qodana results (SARIF, other artifacts, logs) as an artifact to the job. Optional.                         | `false`                           |
| `artifact-name`       | Specify Qodana results artifact name, used for results uploading. Optional.                                       | `Qodana report`                   |
| `cache-dir`           | Directory to store Qodana cache relative to project root directory. Optional.                                     | `.qodana/cache`                   |
| `use-caches`          | Utilize [Gitlab caches](https://docs.gitlab.com/ci/caching/) for Qodana runs. Optional.                           | `true`                            |
| `code-quality-report` | Use [Code quality report](https://docs.gitlab.com/ci/testing/code_quality/) produced by Qodana                    | `true`                            |
| `mr-mode`             | Analyze ONLY changed files in a merge request. Optional.                                                          | `true`                            |
| `post-mr-comment`     | Post a comment with the Qodana results summary to the merge request. Optional.                                    | `true`                            |
| `push-fixes`          | Push Qodana fixes to the repository, can be `none`, `branch` to the current branch, or `merge-request`. Optional. | `none`                            |
| `commit-message`      | Commit message used when quick-fixes applied                                                                      | `🤖 Apply quick-fixes by Qodana`  |
| `os`                  | Used operating system for pipeline run, needed for preconfiguration. Could be 'linux', 'windows' or 'mac'         | `linux`                           |
| `image`               | Linux-only option, required on Linux. A Debian-based image used for job execution, e.g. `jetbrains/qodana-<linter>:{{MINOR_VERSION}}`. If it is not set, the job falls back to Docker-in-Docker, which will be removed in 2027.1 | `docker:27.5.1`                   |
| `windows-tags`        | Windows-only option. Custom runner tags used for the job                                                          | `[saas-windows-medium-amd64]`     |
| `mac-tags`            | macOS-only option. Custom runner tags used for the job                                                            | `[saas-macos-medium-m1]`          |


## Issue Tracker

All the issues, feature requests, and support related to Qodana are handled on [YouTrack][youtrack].

If you'd like to file a new issue, please use the link [YouTrack | New Issue][youtrack-new-issue].

[gh:qodana]: https://github.com/JetBrains/qodana-action/actions/workflows/code_scanning.yml
[youtrack]: https://youtrack.jetbrains.com/issues/QD
[youtrack-new-issue]: https://youtrack.jetbrains.com/newIssue?project=QD&c=Platform%20GitHub%20action
[jb:confluence-on-gh]: https://confluence.jetbrains.com/display/ALL/JetBrains+on+GitHub
[jb:discussions]: https://jb.gg/qodana-discussions
[jb:twitter]: https://twitter.com/Qodana
[jb:docker]: https://hub.docker.com/r/jetbrains/qodana
