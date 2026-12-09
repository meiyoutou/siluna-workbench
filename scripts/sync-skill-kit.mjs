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

// public/latest.json describes published artifacts and is updated separately at release.
