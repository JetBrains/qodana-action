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

// The decisions of publishing gitlab-component/component/ to its GitLab project, without git or file system
// access (that is publish-component.ts), so that they can be tested.

/** The script the component downloads, relative to the repository root. */
export const SCRIPT = 'gitlab/dist/qodana-gitlab.js'
export const SCRIPT_REPOSITORY = 'JetBrains/qodana-action'

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/
const RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/

export interface ComponentInputs {
  /** The commit whose qodana-gitlab.js the component downloads. */
  scriptCommit: string
  /** SHA-256 of qodana-gitlab.js at `scriptCommit`, lowercase hex. */
  scriptSha256: string
  /** A readable ref of the same script for the link in the template: the release tag, or `main`. */
  scriptRef: string
  /** Prefix of the GitLab cache keys: `X.Y` for releases, `main` for main. */
  cachePrefix: string
  /** Version `X.Y.Z` shown in the docs. */
  version: string
}

/** The values of the placeholders in gitlab-component/component/. */
export function componentValues(
  inputs: ComponentInputs
): Record<string, string> {
  return {
    SCRIPT_URL: `https://raw.githubusercontent.com/${SCRIPT_REPOSITORY}/${inputs.scriptCommit}/${SCRIPT}`,
    SCRIPT_SHA256: inputs.scriptSha256,
    SCRIPT_REF: inputs.scriptRef,
    CACHE_PREFIX: inputs.cachePrefix,
    VERSION: inputs.version,
    MINOR_VERSION: minorVersion(inputs.version)
  }
}

function parseVersion(version: string): number[] {
  const match = VERSION.exec(version)
  if (match === null) {
    throw new Error(`Invalid version '${version}', expected X.Y.Z`)
  }
  return match.slice(1).map(Number)
}

/** `X.Y` of a version `X.Y.Z`. */
export function minorVersion(version: string): string {
  const [major, minor] = parseVersion(version)
  return `${major}.${minor}`
}

/** Compares versions `X.Y.Z` numerically: negative if a < b, zero if equal, positive if a > b. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) {
      return x[i] - y[i]
    }
  }
  return 0
}

export interface ReleaseTag {
  /** `vX.Y.Z` */
  tag: string
  /** `X.Y.Z` */
  version: string
  /** The moving tag of the release line, `vX.Y`. */
  minorTag: string
}

export function parseReleaseTag(tag: string): ReleaseTag {
  const match = RELEASE_TAG.exec(tag)
  if (match === null) {
    throw new Error(`'${tag}' is not a vX.Y.Z tag`)
  }
  return {tag, version: match[1], minorTag: `v${minorVersion(match[1])}`}
}

/** The tags of the GitLab project before publishing a release. */
export interface ReleaseState {
  /** The tree of the commit `vX.Y.Z` points to; undefined if the tag doesn't exist. */
  releaseTree: string | undefined
  /**
   * The value of the ref `vX.Y`, the expectation of the push lease (a tag object for annotated legacy tags);
   * undefined if the tag doesn't exist.
   */
  minorTag: string | undefined
  /** All tags of the project. */
  tags: string[]
}

export type ReleasePlan =
  | {push: false; reason: string}
  // push vX.Y.Z and move vX.Y to it; minorLease is the expected current value of vX.Y, '' if it must not exist
  | {push: true; minorLease: string}

/**
 * What to push to publish `release`, whose rendered content is `renderedTree`:
 * - `vX.Y.Z` exists with the same content: nothing, it is already published (both tags are pushed in one atomic
 *   push, so `vX.Y` was moved with it);
 * - `vX.Y.Z` exists with different content: throws, a published tag is never overwritten;
 * - a newer `vX.Y.Z` of the same line exists: throws, releasing an older patch is not supported;
 * - otherwise `vX.Y.Z`, moving `vX.Y` to it.
 */
export function planRelease(
  release: ReleaseTag,
  renderedTree: string,
  state: ReleaseState
): ReleasePlan {
  if (state.releaseTree !== undefined) {
    if (state.releaseTree !== renderedTree) {
      throw new Error(
        `${release.tag} already exists with different content; published tags are never overwritten`
      )
    }
    return {push: false, reason: `${release.tag} is already published`}
  }
  const newer = state.tags
    .filter(tag => RELEASE_TAG.test(tag))
    .map(parseReleaseTag)
    .filter(
      tag =>
        tag.minorTag === release.minorTag &&
        compareVersions(tag.version, release.version) > 0
    )
  if (newer.length > 0) {
    throw new Error(
      `${release.tag} is older than ${newer.map(tag => tag.tag).join(', ')}; releasing an older patch is not supported`
    )
  }
  return {push: true, minorLease: state.minorTag ?? ''}
}
