import {describe, expect, test} from '@jest/globals'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {readTree, render, writeTree} from '../src/render'

const files = (entries: Record<string, string>): Map<string, string> =>
  new Map(Object.entries(entries))

describe('render', () => {
  test('replaces every occurrence in every file', () => {
    const result = render(
      files({'a.yml': 'url: {{URL}} again {{URL}}', 'b.md': 'v{{VERSION}}'}),
      {URL: 'https://example.com', VERSION: '2026.3.1'}
    )
    expect(Object.fromEntries(result)).toEqual({
      'a.yml': 'url: https://example.com again https://example.com',
      'b.md': 'v2026.3.1'
    })
  })

  test('fails on a placeholder without a value', () => {
    expect(() =>
      render(files({'a.yml': '{{URL}} {{SHA256}}'}), {URL: 'x'})
    ).toThrow('a.yml: no value for {{SHA256}}')
  })

  test('fails on a value no file uses', () => {
    expect(() =>
      render(files({'a.yml': '{{URL}}'}), {URL: 'x', VERSION: '1'})
    ).toThrow('value for {{VERSION}} is not used in any file')
  })

  test('fails on an empty value', () => {
    expect(() => render(files({'a.yml': '{{URL}}'}), {URL: ''})).toThrow(
      'empty value for {{URL}}'
    )
  })

  test.each(['{{script_url}}', '{{ URL }}', '{{1URL}}', '{{}}'])(
    'fails on a malformed placeholder %s',
    placeholder => {
      expect(() =>
        render(files({'a.yml': `{{URL}} ${placeholder}`}), {URL: 'x'})
      ).toThrow(`a.yml: invalid placeholder name ${placeholder}`)
    }
  )

  test('fails on a malformed value name', () => {
    expect(() =>
      render(files({'a.yml': '{{URL}}'}), {URL: 'x', url: 'y'})
    ).toThrow("invalid placeholder name 'url'")
  })

  test('fails on braces left after rendering', () => {
    expect(() =>
      render(files({'a.yml': 'ok {{URL}}\n{{ unclosed\nx }}'}), {URL: 'x'})
    ).toThrow(/a\.yml:2: unrendered braces[\s\S]*a\.yml:3: unrendered braces/)
  })

  test('reports all problems at once, each once', () => {
    expect(() =>
      render(files({'a.yml': '{{A}}\n{{ unclosed', 'b.yml': '{{B}}'}), {
        C: 'x'
      })
    ).toThrow(
      new Error(
        [
          'Rendering failed:',
          'a.yml: no value for {{A}}',
          'a.yml:2: unrendered braces: {{ unclosed',
          'b.yml: no value for {{B}}',
          'value for {{C}} is not used in any file'
        ].join('\n  ')
      )
    )
  })
})

describe('readTree and writeTree', () => {
  test('round-trip nested files and dotfiles', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'render-test-'))
    try {
      const source = path.join(tmp, 'source')
      const tree = files({'.editorconfig': 'root', 'templates/t.yml': 'x: 1'})
      writeTree(source, tree)
      expect(readTree(source)).toEqual(tree)
    } finally {
      fs.rmSync(tmp, {recursive: true, force: true})
    }
  })
})

describe('component', () => {
  const values = {
    SCRIPT_URL:
      'https://raw.githubusercontent.com/JetBrains/qodana-action/0123456789abcdef0123456789abcdef01234567/gitlab/dist/qodana-gitlab.js',
    SCRIPT_SHA256:
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    SCRIPT_REF: 'v2026.3.1',
    CACHE_PREFIX: '2026.3',
    VERSION: '2026.3.1',
    MINOR_VERSION: '2026.3'
  }

  test('renders with the values the workflows pass, leaving no placeholders', () => {
    // render() also fails if any value is unused, so this pins the set of placeholders
    const rendered = render(readTree('component'), values)
    expect([...rendered.keys()].sort()).toEqual([
      'CONTRIBUTING.md',
      'README.md',
      'templates/qodana-gitlab-ci.yml'
    ])
    const template = rendered.get('templates/qodana-gitlab-ci.yml')
    expect(template).toContain(
      `QODANA_SCRIPT_ARTIFACT_URL: "${values.SCRIPT_URL}"`
    )
    expect(template).toContain(
      `QODANA_SCRIPT_SHA256: "${values.SCRIPT_SHA256}"`
    )
    expect(template).toContain(
      'https://github.com/JetBrains/qodana-action/blob/v2026.3.1/gitlab/dist/qodana-gitlab.js\n'
    )
    expect(template).toContain('- key: qodana-2026.3-$CI_DEFAULT_BRANCH-')
    expect(rendered.get('README.md')).toContain(
      'qodana/qodana/qodana-gitlab-ci@v2026.3\n'
    )
  })
})
