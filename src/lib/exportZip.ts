import { strFromU8, strToU8, type AsyncUnzipOptions, unzip, zip } from 'fflate'

import type { AgentConversation, AppSettings, ExportData, FavoriteCollection, PromptSkill, SavedWorkflowBackup, Skill, StoredImage, StoredImageThumbnail, TaskRecord, WorkspaceState } from '../types'
import { bytesToDataUrl, dataUrlToBytes } from './dataUrl'
import { getNumberedFileNameBase, sanitizeFileNamePart } from './exportFileName'
import { normalizePromptSkills } from './promptSkills'
import { normalizeCapabilitySkills, type SkillOverride } from './capabilitySkillStore'

type ZipFiles = Record<string, Uint8Array | [Uint8Array, { mtime: Date; level?: 0 }]>

export const MAX_EXPORT_ZIP_BYTES = 2 * 1024 * 1024 * 1024
const DEFAULT_EXPORT_PART_BYTES = 256 * 1024 * 1024
const EXPORT_PART_SAFETY_BYTES = 128 * 1024 * 1024
const ZIP_BASE_OVERHEAD_BYTES = 1024 * 1024
const ZIP_ENTRY_OVERHEAD_BYTES = 1024

export interface BuildExportZipOptions {
  exportConfig?: boolean
  exportTasks?: boolean
}

/** 客户端直接从磁盘读出的原图，ext 须与网页版 dataUrlToBytes 推出的扩展名一致 */
export interface ExportImageFile extends Omit<StoredImage, 'dataUrl'> {
  ext: string
  bytes: Uint8Array
}

/** 客户端直接从磁盘读出的缩略图，ext 规则同上 */
export interface ExportThumbnailFile extends Omit<StoredImageThumbnail, 'thumbnailDataUrl'> {
  ext: string
  bytes: Uint8Array
}

export interface ExportWorkflowImage {
  id: string
  dataUrl: string
  createdAt?: number
}

export interface BuildExportZipParams {
  options: BuildExportZipOptions
  exportedAt: number
  settings: AppSettings
  tasks: TaskRecord[]
  images: Array<StoredImage | ExportImageFile>
  thumbnailsByImageId: Map<string, StoredImageThumbnail | ExportThumbnailFile>
  favoriteCollections: FavoriteCollection[]
  defaultFavoriteCollectionId: string | null
  agentConversations: AgentConversation[]
  imageTasks?: TaskRecord[]
  imageSourceUrls?: Record<string, string>
  workspace?: WorkspaceState
  includeManifestData?: boolean
  backupPart?: ExportData['backupPart']
  /** 技能库数据；调用方从 useSkillStore.getState().skills 取，导出边界统一归一化 / 清洗 */
  skills?: PromptSkill[]
  /** 能力技能；调用方从 useCapabilitySkillStore.getState().mine 取 */
  capabilitySkills?: Skill[]
  /** 内置技能覆盖层；调用方从 useCapabilitySkillStore.getState().builtinOverrides 取 */
  capabilityOverrides?: Record<string, SkillOverride>
  savedWorkflows?: SavedWorkflowBackup[]
  workflowImages?: ExportWorkflowImage[]
}

export interface ExportZipContents {
  manifest: ExportData
  files: Record<string, Uint8Array>
}

export interface ExportImageSize {
  id: string
  bytes: number
}

export interface ExportZipPlanPart {
  imageIds: string[]
  workflowImageIds: string[]
  tasks: TaskRecord[]
  agentConversations: AgentConversation[]
  includeBaseData: boolean
}

const SAFE_SETTINGS_KEYS = new Set([
  'baseUrl', 'model', 'timeout', 'apiMode', 'codexCli', 'apiProxy', 'streamImages',
  'streamPartialImages', 'customProviders', 'providerOrder', 'clearInputAfterSubmit',
  'persistInputOnRestart', 'reuseTaskApiProfileTemporarily', 'alwaysShowRetryButton',
  'saveTasksToActiveFavoriteCollection', 'retryMode', 'allowPromptRewrite',
  'taskCompletionNotification', 'writeLogFile', 'enterSubmit', 'privacyModeShortcut',
  'colorMode', 'uiFont', 'uiFontName', 'monoFont', 'monoFontName', 'showBatchPrompt',
  'batchPromptEnabled', 'batchPromptMode', 'batchPromptConcurrencyLimited',
  'batchPromptConcurrency', 'referenceImageEditAction', 'zipDownloadRoutes',
  'saveLocationMode', 'agentScrollToBottomAfterSubmit', 'agentMaxToolRounds',
  'agentWebSearch', 'agentMathFormattingPrompt', 'agentApiConfigMode',
  'agentTextProfileId', 'agentImageProfileId', 'studioShellEnabled', 'customAppName', 'appIcon', 'homeBgPreset', 'homeBgBlur', 'homeBgTransparentBars', 'homeBgSyncAllTabs', 'transparentPreviewBackdrop', 'fileNaming', 'aiLinkAutoSubmit', 'uiScale',
  'profiles', 'activeProfileId',
])

const SENSITIVE_KEY_PARTS = [
  'apikey', 'accesskey', 'privatekey', 'signingkey', 'mcptoken', 'accesstoken',
  'refreshtoken', 'clientsecret', 'token', 'secret', 'password', 'passwd',
  'authorization', 'credential', 'cookie', 'bearer',
]

function isSensitiveKey(key: string) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part)) || normalized === 'auth'
}

function scrubSecretText(value: string) {
  return value
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi, '$1***')
    .replace(/\bsk-[A-Za-z0-9._-]{4,}/g, 'sk-***')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization)\s*[:=]\s*[^\s"'&,}]+/gi, '$1=***')
}

function scrubSensitive<T>(value: T): T {
  if (typeof value === 'string') return scrubSecretText(value) as T
  if (Array.isArray(value)) return value.map((item) => scrubSensitive(item)) as T
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      next[key] = isSensitiveKey(key) ? '' : scrubSensitive(item)
    }
    return next as T
  }
  return value
}

function getExportSettings(settings: AppSettings): NonNullable<ExportData['settings']> {
  const allowed = Object.fromEntries(
    Object.entries(settings).filter(([key]) => SAFE_SETTINGS_KEYS.has(key)),
  ) as unknown as AppSettings
  return scrubSensitive({
    ...allowed,
    profiles: allowed.profiles,
    customProviders: allowed.customProviders,
  }) as NonNullable<ExportData['settings']>
}

/**
 * 导出边界：技能先按 promptSkills 的既有语义归一化（只保留白名单字段），
 * 再整体过一遍 scrubSensitive，与 settings 完全相同的密钥清洗口径。
 * 提示词 / 负向提示词 / 变量默认值等文本不做内容改写，未知字段（含可能的密钥字段）不会进入备份。
 */
export function serializeSkillsForExport(skills: PromptSkill[]): PromptSkill[] {
  return scrubSensitive(normalizePromptSkills(skills))
}

/** 技能封面图 id 去重列表，供调用方并入待打包图片集合，复用现有 imageFiles / thumbnailFiles 收集逻辑 */
export function collectSkillCoverImageIds(skills: PromptSkill[] | undefined): string[] {
  if (!skills?.length) return []
  return [...new Set(skills
    .map((skill) => skill.coverImageId)
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
}

/**
 * 导入边界：同 ID 覆盖、新 ID 追加，绝不清空现有技能；重复 ID 不产生重复条目。
 * incoming 为 undefined（旧 v4 备份无 skills 字段）时原样返回 existing，保证旧行为完全不变。
 */
export function mergeImportedSkills(existing: PromptSkill[], incoming: PromptSkill[] | undefined): PromptSkill[] {
  if (!incoming?.length) return existing
  const normalizedIncoming = normalizePromptSkills(incoming)
  if (!normalizedIncoming.length) return existing
  const incomingIds = new Set(normalizedIncoming.map((skill) => skill.id))
  // 导入项在前：normalizePromptSkills 同 ID 只保留首条，实现「同 ID 覆盖」；现有技能里不冲突的追加在后
  return normalizePromptSkills([
    ...normalizedIncoming,
    ...existing.filter((skill) => !incomingIds.has(skill.id)),
  ])
}

/** 能力技能导出边界：白名单归一并清掉可能的密钥字段 */
export function serializeCapabilitySkillsForExport(skills: Skill[]): Skill[] {
  return scrubSensitive(normalizeCapabilitySkills(skills))
}

export function collectCapabilityCoverImageIds(skills: Skill[] | undefined): string[] {
  if (!skills?.length) return []
  return [...new Set(skills.flatMap((skill) => [
    skill.coverImageId,
    ...(skill.referenceImageIds ?? []),
  ]).filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
}

export function collectCapabilityOverrideCoverIds(overrides: Record<string, SkillOverride> | undefined): string[] {
  if (!overrides) return []
  return [...new Set(Object.values(overrides).flatMap((override) => [
    override.coverImageId,
    ...(override.referenceImageIds ?? []),
  ]).filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
}

/** 同 ID 覆盖、新 ID 追加；旧备份没有 capabilitySkills 时不动现有数据 */
export function mergeImportedCapabilitySkills(existing: Skill[], incoming: Skill[] | undefined): Skill[] {
  if (!incoming?.length) return existing
  const normalizedIncoming = normalizeCapabilitySkills(incoming)
  if (!normalizedIncoming.length) return existing
  const incomingIds = new Set(normalizedIncoming.map((skill) => skill.id))
  return normalizeCapabilitySkills([
    ...normalizedIncoming,
    ...existing.filter((skill) => !incomingIds.has(skill.id)),
  ])
}

export async function buildExportZip(params: BuildExportZipParams) {
  const exportedAtDate = new Date(params.exportedAt)
  const imageTasks = params.options.exportTasks ? params.imageTasks ?? params.tasks : []
  const imageCreatedAtFallback = getImageCreatedAtFallback(imageTasks)
  const imageFileNameBases = getImageFileNameBases(imageTasks)
  const imageFiles: ExportData['imageFiles'] = {}
  const thumbnailFiles: NonNullable<ExportData['thumbnailFiles']> = {}
  const workflowImageFiles: NonNullable<ExportData['workflowImageFiles']> = {}
  const zipFiles: ZipFiles = {}
  const usedImagePaths = new Set<string>()

  if (params.options.exportTasks) {
    for (const img of params.images) {
      const { ext, bytes } = 'bytes' in img ? img : dataUrlToBytes(img.dataUrl)
      const path = getUniqueImagePath(imageFileNameBases.get(img.id) || `image-${img.id}`, ext, usedImagePaths)
      const pathBase = path.slice('images/'.length, -(ext.length + 1))
      const createdAt = img.createdAt ?? imageCreatedAtFallback.get(img.id) ?? params.exportedAt
      imageFiles[img.id] = {
        path,
        createdAt,
        source: img.source,
        width: img.width,
        height: img.height,
        ...(params.imageSourceUrls?.[img.id] ? { sourceUrl: params.imageSourceUrls[img.id] } : {}),
      }
      zipFiles[path] = [bytes, { mtime: new Date(createdAt), level: 0 }]

      const thumbnail = params.thumbnailsByImageId.get(img.id)
      const thumbnailDataUrl = thumbnail && !('bytes' in thumbnail) ? thumbnail.thumbnailDataUrl : ''
      const thumbnailFile = thumbnail && 'bytes' in thumbnail
        ? thumbnail
        : thumbnailDataUrl ? dataUrlToBytes(thumbnailDataUrl) : null
      if (thumbnail && thumbnailFile) {
        const { ext: thumbnailExt, bytes: thumbnailBytes } = thumbnailFile
        const thumbnailPath = `thumbnails/${pathBase}.${thumbnailExt}`
        imageFiles[img.id].width = imageFiles[img.id].width ?? thumbnail.width
        imageFiles[img.id].height = imageFiles[img.id].height ?? thumbnail.height
        thumbnailFiles[img.id] = {
          path: thumbnailPath,
          width: thumbnail.width,
          height: thumbnail.height,
          thumbnailVersion: thumbnail.thumbnailVersion,
        }
        zipFiles[thumbnailPath] = [thumbnailBytes, { mtime: new Date(createdAt), level: 0 }]
      }
    }
    for (const image of params.workflowImages ?? []) {
      const { ext, bytes } = dataUrlToBytes(image.dataUrl)
      const path = `workflow-images/${sanitizeFileNamePart(image.id) || 'workflow-image'}.${ext}`
      const createdAt = image.createdAt ?? params.exportedAt
      workflowImageFiles[image.id] = { path, createdAt }
      zipFiles[path] = [bytes, { mtime: new Date(createdAt), level: 0 }]
    }
  }

  const manifest: ExportData = {
    version: 5,
    appVersion: __APP_VERSION__,
    exportedAt: exportedAtDate.toISOString(),
  }

  if (params.backupPart) manifest.backupPart = params.backupPart
  if (params.skills !== undefined && params.includeManifestData !== false) {
    manifest.skills = serializeSkillsForExport(params.skills)
  }
  if (params.capabilitySkills !== undefined && params.includeManifestData !== false) {
    manifest.capabilitySkills = serializeCapabilitySkillsForExport(params.capabilitySkills)
  }
  if (params.capabilityOverrides !== undefined && params.includeManifestData !== false) {
    manifest.capabilityOverrides = scrubSensitive(params.capabilityOverrides)
  }
  if (params.options.exportConfig && params.includeManifestData !== false) {
    manifest.settings = getExportSettings(params.settings)
  }
  if (params.options.exportTasks) {
    const exportedTasks = params.tasks.map((task) => {
      const copy = { ...task }
      delete copy.localExportFormat
      return copy
    })
    if (params.includeManifestData !== false || params.tasks.length) manifest.tasks = exportedTasks
    if (params.includeManifestData !== false || params.agentConversations.length) manifest.agentConversations = params.agentConversations
    if (params.includeManifestData !== false) {
      manifest.favoriteCollections = params.favoriteCollections
      manifest.defaultFavoriteCollectionId = params.defaultFavoriteCollectionId
      if (params.workspace) manifest.workspace = params.workspace
    }
    manifest.imageFiles = imageFiles
    manifest.thumbnailFiles = thumbnailFiles
    manifest.workflowImageFiles = workflowImageFiles
    if (params.includeManifestData !== false && params.savedWorkflows !== undefined) {
      manifest.savedWorkflows = scrubSensitive(params.savedWorkflows)
    }
  }

  zipFiles['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { mtime: exportedAtDate }]

  return {
    manifest,
    bytes: await new Promise<Uint8Array>((resolve, reject) => {
      zip(zipFiles, { level: 6 }, (err, bytes) => {
        if (err) {
          reject(err)
          return
        }
        resolve(bytes)
      })
    }),
  }
}

export function getExportZipPlan(
  params: Omit<BuildExportZipParams, 'images' | 'thumbnailsByImageId'>,
  images: ExportImageSize[],
  options: { maxBytes?: number; partBytes?: number; workflowImages?: ExportImageSize[] } = {},
) {
  const maxBytes = options.maxBytes ?? MAX_EXPORT_ZIP_BYTES
  const safetyBytes = Math.min(EXPORT_PART_SAFETY_BYTES, Math.floor(maxBytes * 0.1))
  const partBytes = Math.min(options.partBytes ?? DEFAULT_EXPORT_PART_BYTES, maxBytes - safetyBytes)
  const manifestBytes = getBaseManifestEstimatedBytes(params)
  const plannedTasks = params.options.exportTasks ? params.tasks : []
  const plannedConversations = params.options.exportTasks ? params.agentConversations : []
  const plannedWorkflowImages = params.options.exportTasks ? options.workflowImages ?? [] : []
  const taskBytes = plannedTasks.map(getJsonEstimatedBytes)
  const conversationBytes = plannedConversations.map(getJsonEstimatedBytes)
  const plannedImages = params.options.exportTasks ? images : []
  const estimatedBytes = manifestBytes
    + taskBytes.reduce((total, bytes) => total + bytes, 0)
    + conversationBytes.reduce((total, bytes) => total + bytes, 0)
    + plannedImages.reduce((total, image) => total + image.bytes, 0)
    + plannedWorkflowImages.reduce((total, image) => total + image.bytes, 0)
  if (estimatedBytes < partBytes) {
    return [{
      imageIds: plannedImages.map((image) => image.id),
      workflowImageIds: plannedWorkflowImages.map((image) => image.id),
      tasks: plannedTasks,
      agentConversations: plannedConversations,
      includeBaseData: true,
    }]
  }

  const parts: ExportZipPlanPart[] = [{ imageIds: [], workflowImageIds: [], tasks: [], agentConversations: [], includeBaseData: true }]
  const sizes = [manifestBytes]
  const addItem = (bytes: number, errorMessage: string, append: (part: ExportZipPlanPart) => void) => {
    let index = parts.length - 1
    const hasItems = parts[index].imageIds.length > 0 || parts[index].workflowImageIds.length > 0 || parts[index].tasks.length > 0 || parts[index].agentConversations.length > 0
    if (hasItems && sizes[index] + bytes >= partBytes) {
      parts.push({ imageIds: [], workflowImageIds: [], tasks: [], agentConversations: [], includeBaseData: false })
      sizes.push(ZIP_BASE_OVERHEAD_BYTES)
      index++
    }
    if (sizes[index] + bytes >= maxBytes) throw new Error(errorMessage)
    append(parts[index])
    sizes[index] += bytes
  }

  for (let index = 0; index < plannedTasks.length; index++) {
    addItem(taskBytes[index], '单条任务或 Agent 对话超过 2 GB，无法生成备份。', (part) => part.tasks.push(plannedTasks[index]))
  }
  for (let index = 0; index < plannedConversations.length; index++) {
    addItem(conversationBytes[index], '单条任务或 Agent 对话超过 2 GB，无法生成备份。', (part) => part.agentConversations.push(plannedConversations[index]))
  }
  for (const image of plannedImages) {
    addItem(image.bytes, `图片 ${image.id} 过大，无法放入小于 2 GB 的备份分卷。`, (part) => part.imageIds.push(image.id))
  }
  for (const image of plannedWorkflowImages) {
    addItem(image.bytes, `工作流图片 ${image.id} 过大，无法放入小于 2 GB 的备份分卷。`, (part) => part.workflowImageIds.push(image.id))
  }
  return parts
}

export function createExportBlob(bytes: Uint8Array): Blob {
  if (bytes.byteLength >= MAX_EXPORT_ZIP_BYTES) {
    throw new Error('生成的备份文件超过浏览器支持的大小，请重试。')
  }
  const parts: BlobPart[] = []
  const chunkBytes = 256 * 1024 * 1024
  for (let offset = 0; offset < bytes.byteLength; offset += chunkBytes) {
    parts.push(bytes.subarray(offset, Math.min(offset + chunkBytes, bytes.byteLength)) as BlobPart)
  }
  return new Blob(parts, { type: 'application/zip' })
}

export async function readExportZipManifest(bytes: Uint8Array, validateFiles = true): Promise<ExportData> {
  const entryNames = new Set<string>()
  const files = await unzipFiles(bytes, { filter: (file) => {
    if (validateFiles) entryNames.add(file.name)
    return file.name === 'manifest.json'
  } })
  const manifestBytes = files['manifest.json']
  if (!manifestBytes) throw new Error('ZIP 中缺少 manifest.json')
  const manifest = JSON.parse(strFromU8(manifestBytes)) as ExportData
  if (validateFiles) assertExportZipFiles(manifest, (path) => entryNames.has(path))
  return manifest
}

export async function readExportZip(bytes: Uint8Array): Promise<ExportZipContents> {
  const files = await unzipFiles(bytes)
  const manifestBytes = files['manifest.json']
  if (!manifestBytes) throw new Error('ZIP 中缺少 manifest.json')
  const manifest = JSON.parse(strFromU8(manifestBytes)) as ExportData
  assertExportZipFiles(manifest, (path) => files[path] != null)

  return {
    manifest,
    files,
  }
}

function unzipFiles(bytes: Uint8Array, options: AsyncUnzipOptions = {}) {
  return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(bytes, options, (err, files) => {
      if (err) {
        reject(err)
        return
      }
      resolve(files)
    })
  })
}

function assertExportZipFiles(manifest: ExportData, hasFile: (path: string) => boolean) {
  const paths = [
    ...Object.values(manifest.imageFiles ?? {}).map((file) => file.path),
    ...Object.values(manifest.thumbnailFiles ?? {}).map((file) => file.path),
    ...Object.values(manifest.workflowImageFiles ?? {}).map((file) => file.path),
  ]
  const missingPath = paths.find((path) => !hasFile(path))
  if (missingPath) throw new Error(`ZIP 中缺少 ${missingPath}`)
}

function getBaseManifestEstimatedBytes(params: Omit<BuildExportZipParams, 'images' | 'thumbnailsByImageId'>) {
  const manifest = {
    version: 5,
    appVersion: __APP_VERSION__,
    exportedAt: new Date(params.exportedAt).toISOString(),
    ...(params.skills !== undefined ? { skills: serializeSkillsForExport(params.skills) } : {}),
    ...(params.capabilitySkills !== undefined ? { capabilitySkills: serializeCapabilitySkillsForExport(params.capabilitySkills) } : {}),
    ...(params.capabilityOverrides !== undefined ? { capabilityOverrides: params.capabilityOverrides } : {}),
    ...(params.options.exportConfig ? { settings: getExportSettings(params.settings) } : {}),
    ...(params.options.exportTasks ? {
      tasks: [],
      favoriteCollections: params.favoriteCollections,
      defaultFavoriteCollectionId: params.defaultFavoriteCollectionId,
      agentConversations: [],
      ...(params.savedWorkflows !== undefined ? { savedWorkflows: scrubSensitive(params.savedWorkflows) } : {}),
      ...(params.workspace ? { workspace: params.workspace } : {}),
    } : {}),
  }
  return ZIP_BASE_OVERHEAD_BYTES + strToU8(JSON.stringify(manifest)).byteLength
}

function getJsonEstimatedBytes(value: unknown) {
  return strToU8(JSON.stringify(value)).byteLength + ZIP_ENTRY_OVERHEAD_BYTES
}

/** 按文件字节数估算，客户端直接用磁盘上的文件大小，无需读出图片 */
export function getExportFileEstimatedBytes(imageBytes: number, thumbnailBytes?: number) {
  return imageBytes + (thumbnailBytes ?? 0) + ZIP_ENTRY_OVERHEAD_BYTES * (thumbnailBytes != null ? 2 : 1)
}

export function readExportZipFileAsDataUrl(files: Record<string, Uint8Array>, path: string): string | null {
  const bytes = files[path]
  if (!bytes) return null
  return bytesToDataUrl(bytes, path)
}

function getImageCreatedAtFallback(tasks: TaskRecord[]) {
  const imageCreatedAtFallback = new Map<string, number>()

  for (const task of tasks) {
    for (const id of [
      ...(task.inputImageIds || []),
      ...(task.maskImageId ? [task.maskImageId] : []),
      ...(task.outputImages || []),
      ...(task.transparentOriginalImages || []),
      ...(task.streamPartialImageIds || []),
    ]) {
      if (!id) continue
      const prev = imageCreatedAtFallback.get(id)
      if (prev == null || task.createdAt < prev) imageCreatedAtFallback.set(id, task.createdAt)
    }
  }

  return imageCreatedAtFallback
}

function getImageFileNameBases(tasks: TaskRecord[]) {
  const bases = new Map<string, string>()

  for (const task of tasks) addImageFileNameBases(bases, task.outputImages || [], `task-${task.id}`)
  for (const task of tasks) addImageFileNameBases(bases, task.transparentOriginalImages || [], `task-${task.id}-orig`)
  for (const task of tasks) addImageFileNameBases(bases, task.streamPartialImageIds || [], `task-${task.id}-partial`)
  for (const task of tasks) addImageFileNameBases(bases, task.inputImageIds || [], `task-${task.id}-input`)
  for (const task of tasks) {
    if (task.maskImageId && !bases.has(task.maskImageId)) bases.set(task.maskImageId, `task-${task.id}-mask`)
  }

  return bases
}

function addImageFileNameBases(bases: Map<string, string>, imageIds: string[], fileNameBase: string) {
  const ids = imageIds.filter(Boolean)
  for (let index = 0; index < ids.length; index++) {
    if (bases.has(ids[index])) continue
    bases.set(ids[index], getNumberedFileNameBase(fileNameBase, index, ids.length))
  }
}

function getUniqueImagePath(fileNameBase: string, ext: string, usedPaths: Set<string>) {
  const base = sanitizeFileNamePart(fileNameBase) || 'image'
  let path = `images/${base}.${ext}`
  let duplicateIndex = 2
  while (usedPaths.has(path)) {
    path = `images/${base}-${String(duplicateIndex).padStart(2, '0')}.${ext}`
    duplicateIndex++
  }
  usedPaths.add(path)
  return path
}
