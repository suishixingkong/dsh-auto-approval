import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

test('manifest declares bundle, client, exports and DSH engine compatibility', () => {
  assert.equal(pkg.name, 'dsh-auto-approval')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines.dsh, '>=0.3.0-rc.2')
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  for (const rel of ['.', './client', './package.json', './locale/*.json', './icon']) {
    assert.equal(typeof pkg.exports[rel], 'string', `missing export ${rel}`)
  }
  for (const rel of [pkg.main, pkg.exports['./client'], pkg.icon, pkg.dsh.bundle.patch]) {
    assert.equal(existsSync(path.join(root, rel)), true, `missing ${rel}`)
    assert.ok(statSync(path.join(root, rel)).isFile())
  }
  assert.match(readFileSync(path.join(root, pkg.dsh.bundle.patch), 'utf8'), /name: 'dsh-auto-approval'/)
  const license = readFileSync(path.join(root, 'LICENSE'), 'utf8')
  assert.match(license, /^MIT \+ No Capture License \(MITNC-1\.1\)/)
  assert.match(license, /SPDX-License-Identifier: LicenseRef-MITNC-1\.1/)
  assert.match(license, /Copyright \(c\) 2026 dsh-auto-approval contributors/)
  assert.doesNotMatch(license, /The Shop/)
})

test('DSH engine range accepts v0.3.0 and every later release using DSH includePrerelease semantics', () => {
  const range = pkg.engines.dsh
  for (const version of ['0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.3.0', '0.3.1', '0.3.99', '0.4.0-alpha.1', '0.4.0', '0.5.0', '1.0.0', '1.2.3']) {
    assert.equal(semver.satisfies(version, range, { includePrerelease: true }), true, `${version} should satisfy ${range}`)
  }
  for (const version of ['0.3.0-rc.1', '0.3.0-alpha.1', '0.2.9', '0.2.0', '0.1.0']) {
    assert.equal(semver.satisfies(version, range, { includePrerelease: true }), false, `${version} should not satisfy ${range}`)
  }
})

test('locale metadata and icon are present and valid', () => {
  const zh = JSON.parse(readFileSync(path.join(root, 'locale/zh.json'), 'utf8'))
  const en = JSON.parse(readFileSync(path.join(root, 'locale/en.json'), 'utf8'))
  for (const dict of [zh, en]) {
    assert.equal(typeof dict.meta.title, 'string')
    assert.ok(dict.meta.title.length > 1)
    assert.equal(typeof dict.meta.description, 'string')
    assert.ok(dict.meta.description.length > 30)
    assert.equal('detail' in dict.meta, false, 'README fallback is used instead of a detail image document')
  }
  assert.notEqual(zh.meta.title, en.meta.title)
  const iconPath = path.join(root, pkg.icon)
  const icon = readFileSync(iconPath, 'utf8')
  assert.ok(statSync(iconPath).size < 256 * 1024)
  assert.match(icon, /<svg[^>]+width="36"[^>]+height="36"[^>]+viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<script|<style|<text|<foreignObject|onload=|onclick=/i)
  assert.doesNotMatch(icon, /<rect[^>]+width="36"[^>]+height="36"/, 'icon should not draw a tile background')
})

test('README and changelog exist with documented commands and rule syntax', () => {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8')
  assert.ok(readme.length > 2000)
  for (const term of ['单次允许', '本会话内允许', '永久允许', '拒绝', '黑名单', '高级', '全量允许', '普通允许', '模型审批', 'npm test']) {
    assert.equal(readme.includes(term), true, `README should mention ${term}`)
  }
  assert.match(readme, /MITNC-1\.1/)
  assert.match(readme, /No Capture/)
  const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
  assert.match(changelog, /0\.1\.0/)
  assert.match(changelog, /MITNC-1\.1/)
})
