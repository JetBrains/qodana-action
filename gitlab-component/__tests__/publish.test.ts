import {describe, expect, test} from '@jest/globals'
import {
  compareVersions,
  componentValues,
  minorVersion,
  parseReleaseTag,
  planRelease
} from '../src/publish'

const COMMIT = 'c'.repeat(40)

describe('componentValues', () => {
  test('pins the script to the commit and derives the minor version', () => {
    expect(
      componentValues({
        scriptCommit: COMMIT,
        scriptSha256: 'f'.repeat(64),
        scriptRef: 'v2026.3.1',
        cachePrefix: '2026.3',
        version: '2026.3.1'
      })
    ).toEqual({
      SCRIPT_URL: `https://raw.githubusercontent.com/JetBrains/qodana-action/${COMMIT}/gitlab/dist/qodana-gitlab.js`,
      SCRIPT_SHA256: 'f'.repeat(64),
      SCRIPT_REF: 'v2026.3.1',
      CACHE_PREFIX: '2026.3',
      VERSION: '2026.3.1',
      MINOR_VERSION: '2026.3'
    })
  })

  test('fails on an invalid version', () => {
    expect(() =>
      componentValues({
        scriptCommit: COMMIT,
        scriptSha256: 'f'.repeat(64),
        scriptRef: 'main',
        cachePrefix: 'main',
        version: '2026.3'
      })
    ).toThrow("Invalid version '2026.3'")
  })
})

describe('versions', () => {
  test.each([
    ['2026.3.10', '2026.3.9', 1],
    ['2026.3.9', '2026.3.10', -1],
    ['2026.10.0', '2026.9.5', 1],
    ['2027.1.0', '2026.3.1', 1],
    ['2026.3.1', '2026.3.1', 0]
  ])('compares %s and %s numerically', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign)
  })

  test('minorVersion', () => {
    expect(minorVersion('2026.3.1')).toBe('2026.3')
  })
})

describe('parseReleaseTag', () => {
  test('parses vX.Y.Z', () => {
    expect(parseReleaseTag('v2026.3.1')).toEqual({
      tag: 'v2026.3.1',
      version: '2026.3.1',
      minorTag: 'v2026.3'
    })
  })

  test.each(['2026.3.1', 'v2026.3', 'v2026.3.1-rc', 'testing', 'v2026.3.1 '])(
    'rejects %p',
    tag => {
      expect(() => parseReleaseTag(tag)).toThrow('is not a vX.Y.Z tag')
    }
  )
})

describe('planRelease', () => {
  const release = parseReleaseTag('v2026.3.2')
  const LEASE = 'o'.repeat(40)

  test('skips a published release, even if a newer patch exists', () => {
    expect(
      planRelease(release, 'tree', {
        releaseTree: 'tree',
        minorTag: LEASE,
        tags: ['v2026.3', 'v2026.3.2', 'v2026.3.3']
      })
    ).toEqual({push: false, reason: 'v2026.3.2 is already published'})
  })

  test('never overwrites a published release with different content', () => {
    expect(() =>
      planRelease(release, 'tree', {
        releaseTree: 'other',
        minorTag: LEASE,
        tags: ['v2026.3', 'v2026.3.2']
      })
    ).toThrow('v2026.3.2 already exists with different content')
  })

  test('creates a missing minor tag, leasing on its absence', () => {
    expect(
      planRelease(release, 'tree', {
        releaseTree: undefined,
        minorTag: undefined,
        tags: ['v2026.2', 'v2026.2.5']
      })
    ).toEqual({push: true, minorLease: ''})
  })

  test('moves the minor tag, leasing on its value', () => {
    expect(
      planRelease(release, 'tree', {
        releaseTree: undefined,
        minorTag: LEASE,
        // a legacy line has only vX.Y; patches of other lines don't matter
        tags: ['v2026.3', 'v2026.3.1', 'v2026.4.0', 'v2026.3.9-rc', 'testing']
      })
    ).toEqual({push: true, minorLease: LEASE})
  })

  test.each([['v2026.3.3'], ['v2026.3.10'], ['v2026.3.1', 'v2026.3.3']])(
    'refuses to release an older patch than %s',
    (...tags) => {
      expect(() =>
        planRelease(release, 'tree', {
          releaseTree: undefined,
          minorTag: LEASE,
          tags: ['v2026.3', ...tags]
        })
      ).toThrow('releasing an older patch is not supported')
    }
  )
})
