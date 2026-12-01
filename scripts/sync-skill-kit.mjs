#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dest = resolve('public/skill-kit')
const destManifestPath = join(dest, 'MANIFEST.json')

if (!existsSync(destManifestPath)) {
  console.warn(`[skill-kit] 未找到技能包：${destManifestPath}；跳过打包。`)
  process.exit(0)
}

const manifest = JSON.parse(readFileSync(destManifestPath, 'utf8'))
if (Array.isArray(manifest.skills) && manifest.skills.length > 0) {
  const skills = manifest.skills.map((item) => {
    const base = item.path.endsWith('/') ? item.path : `${item.path}/`
    const skill = JSON.parse(readFileSync(join(dest, `${base}skill.json`), 'utf8'))
    const prompt = readFileSync(join(dest, `${base}prompt.md`), 'utf8')
    return { key: skill.key, skill, prompt }
  })
  const bundlePath = join(dest, 'BUNDLE.json')
  writeFileSync(bundlePath, JSON.stringify({ manifest, skills }), 'utf8')
  console.log(`[skill-kit] 已生成合并索引 public/skill-kit/BUNDLE.json（共 ${skills.length} 条技能，单次请求即可加载）。`)
}

// 同步更新 public/latest.json 的最新版本号与下载地址，确保静态站点与构建产物始终指向当前最新版本
const pkgPath = resolve('package.json')
const latestJsonPath = resolve('public/latest.json')
if (existsSync(pkgPath) && existsSync(latestJsonPath)) {
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    const latest = JSON.parse(readFileSync(latestJsonPath, 'utf8'))
    const ver = String(pkg.version || '').trim()
    if (ver && latest.version !== ver) {
      const replaceVerUrl = (u) =>
        typeof u === 'string'
          ? u
              .replace(/\/releases\/download\/v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?\//g, `/releases/download/v${ver}/`)
              .replace(/Siluna-v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?-/g, `Siluna-v${ver}-`)
          : u
      latest.version = ver
      if (latest.platforms && typeof latest.platforms === 'object') {
        for (const plat of Object.values(latest.platforms)) {
          if (plat && typeof plat === 'object') {
            if (typeof plat.url === 'string') plat.url = replaceVerUrl(plat.url)
            if (Array.isArray(plat.fallback_urls)) {
              plat.fallback_urls = plat.fallback_urls.map(replaceVerUrl)
            }
          }
        }
      }
      writeFileSync(latestJsonPath, `${JSON.stringify(latest, null, 2)}\n`, 'utf8')
      console.log(`[updater] 已自动同步 public/latest.json 版本至 v${ver}`)
    }
  } catch (err) {
    console.warn('[updater] 同步 public/latest.json 失败：', err)
  }
}



