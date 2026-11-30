/*
 * Copyright 2021-2026 JetBrains s.r.o.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Publishes gitlab-component/component/ to its GitLab projects. Bundled into the committed
// gitlab-component/dist/publish-component.js and run from the repository root by .github/workflows/gitlab-main.yml,
// .github/workflows/release.yml and .github/workflows/node.yml, with plain `node` and no npm dependencies:
//
//   node gitlab-component/dist/publish-component.js main            render the checked-out main, push it to main
//   node gitlab-component/dist/publish-component.js release vX.Y.Z  render the checked-out tag, push the tags vX.Y.Z and vX.Y
//   node gitlab-component/dist/publish-component.js dev <branch>    render the checked-out commit, force-push it to
//                                                                   dev/<branch> of the dev project
//
// Environment:
//   GITLAB_DEPLOY_KEY  private SSH key of a deploy key with write access to the GitLab project of the mode
//
// The decisions are in publish.ts; this file only runs git. See the GitLab section of CONTRIBUTING.md.

import {execFileSync, spawnSync} from 'child_process'
import {createHash} from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {Files, readTree, render, writeTree} from './render'
import {
  componentValues,
  minorVersion,
  parseReleaseTag,
  planRelease,
  SCRIPT,
  SCRIPT_REPOSITORY
} from './publish'

// from https://docs.gitlab.com/user/gitlab_com/#ssh-known_hosts-entries
const GITLAB_HOST_KEY =
  'gitlab.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf'
const GITLAB_PROJECT = 'qodana/qodana'
// for testing the component of a branch before it is merged; never used by the docs
const GITLAB_DEV_PROJECT = 'qodana/qodana-dev'
const COMPONENT_DIR = 'gitlab-component/component'
// qodana-gitlab.js alone is larger than the 1 MiB default
const MAX_BUFFER = 64 * 1024 * 1024

/** Runs git, failing on a non-zero exit code; returns its trimmed output. Errors go to the log. */
function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'inherit']
  }).trim()
}

/** Runs git, returning whether it exited with zero. */
function gitSucceeds(args: string[], cwd: string): boolean {
  const result = spawnSync('git', args, {cwd, stdio: 'inherit'})
  if (result.error) {
    throw result.error
  }
  return result.status === 0
}

/** The object `ref` points to, or undefined if it doesn't exist. */
function resolve(ref: string, cwd: string): string | undefined {
  const result = spawnSync('git', ['rev-parse', '-q', '--verify', ref], {
    cwd,
    encoding: 'utf8'
  })
  if (result.error) {
    throw result.error
  }
  return result.status === 0 ? result.stdout.trim() : undefined
}

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set`)
  }
  return value
}

/** Renders gitlab-component/component/ of the current repository so that it downloads qodana-gitlab.js at `scriptCommit`. */
function renderComponent(
  scriptCommit: string,
  scriptRef: string,
  cachePrefix: string,
  version: string
): Files {
  const script = execFileSync('git', ['show', `${scriptCommit}:${SCRIPT}`], {
    maxBuffer: MAX_BUFFER
  })
  const values = componentValues({
    scriptCommit,
    scriptSha256: createHash('sha256').update(script).digest('hex'),
    scriptRef,
    cachePrefix,
    version
  })
  return render(readTree(COMPONENT_DIR), values)
}

function cliVersion(): string {
  const cli = JSON.parse(fs.readFileSync('common/cli.json', 'utf8')) as {
    version: string
  }
  return cli.version
}

/** Clones the GitLab `project` into a temporary directory, runs `action` in it, and deletes the directory. */
function withClone(project: string, action: (dir: string) => void): void {
  const key = requiredEnv('GITLAB_DEPLOY_KEY')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qodana-gitlab-'))
  try {
    const keyFile = path.join(tmp, 'deploy-key')
    const knownHosts = path.join(tmp, 'known_hosts')
    // ssh rejects a key file without the final newline
    fs.writeFileSync(keyFile, `${key.replace(/\r/g, '').trimEnd()}\n`, {
      mode: 0o600
    })
    fs.writeFileSync(knownHosts, `${GITLAB_HOST_KEY}\n`)
    process.env.GIT_SSH_COMMAND = `ssh -i '${keyFile}' -o IdentitiesOnly=yes -o UserKnownHostsFile='${knownHosts}' -o StrictHostKeyChecking=yes`

    const dir = path.join(tmp, 'project')
    git(['clone', '-q', `git@gitlab.com:${project}.git`, dir])
    // the identity node.yml uses for its commits
    git(['config', 'user.name', 'qodana-bot'], dir)
    git(['config', 'user.email', 'qodana-support@jetbrains.com'], dir)
    action(dir)
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true})
  }
}

/**
 * Replaces the whole tree of the clone with `files` and stages it, so the next commit contains exactly `files`
 * and additions, deletions and renames in gitlab-component/component/ propagate.
 */
function replaceTree(dir: string, files: Files): void {
  // deletes every tracked file from the index and the disk; --ignore-unmatch for an empty project
  git(['rm', '-r', '-q', '--ignore-unmatch', '--', '.'], dir)
  writeTree(dir, files)
  git(['add', '--', ...files.keys()], dir)
}

function publishMain(): void {
  if (git(['rev-parse', '--is-shallow-repository']) !== 'false') {
    throw new Error(
      `Needs the full history to find the last commit that changed ${SCRIPT}`
    )
  }
  // the last commit that changed the script, so unrelated commits leave the rendered component unchanged
  const scriptCommit = git(['log', '-1', '--format=%H', '--', SCRIPT])
  const files = renderComponent(scriptCommit, 'main', 'main', cliVersion())

  withClone(GITLAB_PROJECT, dir => {
    replaceTree(dir, files)
    if (gitSucceeds(['diff', '--cached', '--quiet'], dir)) {
      console.log('main is up to date')
      return
    }
    git(
      [
        'commit',
        '-q',
        '-m',
        `Publish ${SCRIPT_REPOSITORY} main with the script from ${scriptCommit}`
      ],
      dir
    )
    git(['push', 'origin', 'HEAD:refs/heads/main'], dir)
  })
}

function publishRelease(tag: string): void {
  const release = parseReleaseTag(tag)
  const files = renderComponent(
    git(['rev-parse', 'HEAD']),
    release.tag,
    minorVersion(release.version),
    release.version
  )

  withClone(GITLAB_PROJECT, dir => {
    // tags of earlier releases point to commits that are on no branch, so clone doesn't fetch them
    git(['fetch', '-q', 'origin', '+refs/tags/*:refs/tags/*'], dir)
    const state = {
      releaseTree: resolve(`refs/tags/${release.tag}^{tree}`, dir),
      minorTag: resolve(`refs/tags/${release.minorTag}`, dir),
      tags: git(['tag', '-l'], dir).split('\n').filter(Boolean)
    }
    replaceTree(dir, files)
    const plan = planRelease(release, git(['write-tree'], dir), state)
    if (!plan.push) {
      console.log(plan.reason)
      return
    }

    // on top of main, which itself is not pushed
    git(['commit', '-q', '--allow-empty', '-m', `Release ${release.tag}`], dir)
    git(
      [
        'push',
        '--atomic',
        // vX.Y must still have the value read above; no '+' in its refspec, it would disable the lease
        `--force-with-lease=refs/tags/${release.minorTag}:${plan.minorLease}`,
        'origin',
        // a plain push never updates an existing tag, so a concurrent run creating vX.Y.Z fails this push
        `HEAD:refs/tags/${release.tag}`,
        `HEAD:refs/tags/${release.minorTag}`
      ],
      dir
    )
  })
}

function publishDev(branch: string): void {
  // the checked-out commit itself, so no history is needed; the job checks out the head of the branch,
  // not the merge commit of a pull request, which GitHub may delete
  const commit = git(['rev-parse', 'HEAD'])
  // the cache stores scripts by their SHA-256, so all dev branches can share it
  const files = renderComponent(commit, commit, 'dev', cliVersion())

  withClone(GITLAB_DEV_PROJECT, dir => {
    // on top of main of the dev project, replacing whatever the branch had
    replaceTree(dir, files)
    git(
      [
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        `Publish ${SCRIPT_REPOSITORY} ${branch} at ${commit}`
      ],
      dir
    )
    git(['push', '--force', 'origin', `HEAD:refs/heads/dev/${branch}`], dir)
  })
}

function main(args: string[]): void {
  if (args.length === 1 && args[0] === 'main') {
    publishMain()
  } else if (args.length === 2 && args[0] === 'release') {
    publishRelease(args[1])
  } else if (args.length === 2 && args[0] === 'dev' && args[1] !== '') {
    publishDev(args[1])
  } else {
    throw new Error(
      'Usage: publish-component main | publish-component release vX.Y.Z | publish-component dev <branch>'
    )
  }
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(
    `::error::${error instanceof Error ? error.message : String(error)}`
  )
  process.exit(1)
}
