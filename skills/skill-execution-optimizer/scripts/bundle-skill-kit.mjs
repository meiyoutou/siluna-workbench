#!/usr/bin/env node
/**
 * 通用技能包单次请求合并索引构建器 (`bundle-skill-kit.mjs`)
 *
 * 解决痛点：
 * 当应用内置数十个结构化技能（每个技能含 `skill.json` + `prompt.md`）时，
 * 传统逐个 fetch 会产生 2N+1 次串行/并发请求瀑布。
 * 本脚本在构建期将 `MANIFEST.json` 与所有子技能合并为单个 `BUNDLE.json`，使客户端仅需 1 次请求即可完成全量加载。
 *
 * 用法：
 *   node bundle-skill-kit.mjs [skill-kit-dir]
 *   默认目录：public/skill-kit
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const targetArg = process.argv[2] || 'public/skill-kit'
const dest = resolve(targetArg)
const destManifestPath = join(dest, 'MANIFEST.json')

if (!existsSync(destManifestPath)) {
  console.warn(`[skill-kit] 未找到技能包清单：${destManifestPath}；跳过打包。`)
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
  console.log(`[skill-kit] 已生成合并索引 ${bundlePath}（共 ${skills.length} 条技能，单次请求即可加载）。`)
}
