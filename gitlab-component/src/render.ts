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

// Renders the GitLab component (gitlab-component/component/) by replacing {{NAME}} placeholders.
// Deliberately strict, a malformed placeholder name, a placeholder without a value,
// a value no file uses, an empty value, or any {{ / }} left after rendering is an error.

import * as fs from 'fs'
import * as path from 'path'

/** File contents keyed by a path relative to the tree root, with `/` separators. */
export type Files = Map<string, string>

// anything between {{ and }} on one line, so that a malformed name is reported as such instead of as
// stray braces
const PLACEHOLDER = /\{\{([^{}\n]*)\}\}/g
// the only valid placeholder names, in files and in values
const NAME = /^[A-Z][A-Z0-9_]*$/

/**
 * Replaces every `{{NAME}}` placeholder in `files` with its value. Pure: reads and writes nothing on disk.
 *
 * @param files the tree to render, as returned by {@link readTree}: file contents keyed by a path relative to
 *   the tree root with `/` separators, e.g. `templates/qodana-gitlab-ci.yml`. Not modified.
 * @param values placeholder values keyed by placeholder name without braces, e.g.
 *   `{SCRIPT_URL: 'https://…', VERSION: '2026.3.1'}`. Every name must match {@link NAME}, every value must be
 *   non-empty and used in at least one file.
 * @returns the rendered tree, with the same paths as `files`.
 * @throws Error listing every problem found, if any: a malformed placeholder name, a placeholder without
 *   a value, an unused or empty value, or `{{` / `}}` left after rendering.
 */
export function render(
  files: ReadonlyMap<string, string>,
  values: Readonly<Record<string, string>>
): Files {
  const errors: string[] = []
  const used = new Set<string>()

  for (const [name, value] of Object.entries(values)) {
    if (!NAME.test(name)) {
      errors.push(`invalid placeholder name '${name}'`)
    }
    if (value === '') {
      errors.push(`empty value for {{${name}}}`)
    }
  }

  const rendered: Files = new Map()
  for (const [file, content] of files) {
    const invalid = new Set<string>()
    const missing = new Set<string>()
    // a placeholder reported as invalid or missing is dropped, so that it is not reported again as braces;
    // the result is then never used, as render throws
    const result = content.replace(PLACEHOLDER, (_, name: string) => {
      if (!NAME.test(name)) {
        invalid.add(name)
        return ''
      }
      if (!Object.hasOwn(values, name)) {
        missing.add(name)
        return ''
      }
      used.add(name)
      return values[name]
    })
    for (const name of invalid) {
      errors.push(`${file}: invalid placeholder name {{${name}}}`)
    }
    for (const name of missing) {
      errors.push(`${file}: no value for {{${name}}}`)
    }
    result.split('\n').forEach((line, index) => {
      if (line.includes('{{') || line.includes('}}')) {
        errors.push(`${file}:${index + 1}: unrendered braces: ${line.trim()}`)
      }
    })
    rendered.set(file, result)
  }

  for (const name of Object.keys(values)) {
    if (!used.has(name)) {
      errors.push(`value for {{${name}}} is not used in any file`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`Rendering failed:\n  ${errors.join('\n  ')}`)
  }
  return rendered
}

/** Reads every file under `root`, dotfiles included. Files are read as UTF-8 text. */
export function readTree(root: string): Files {
  const files: Files = new Map()
  for (const entry of fs.readdirSync(root, {
    recursive: true,
    withFileTypes: true
  })) {
    if (entry.isDirectory()) continue
    const file = path.join(entry.parentPath, entry.name)
    if (!entry.isFile()) {
      throw new Error(
        `${file}: only regular files and directories are supported`
      )
    }
    const relative = path.relative(root, file).split(path.sep).join('/')
    files.set(relative, fs.readFileSync(file, 'utf8'))
  }
  return files
}

/** Writes `files` under `root`, creating directories as needed and overwriting existing files. */
export function writeTree(
  root: string,
  files: ReadonlyMap<string, string>
): void {
  for (const [file, content] of files) {
    const target = path.join(root, ...file.split('/'))
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, content)
  }
}
