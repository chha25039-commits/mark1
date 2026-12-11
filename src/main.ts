import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Muxer, ArrayBufferTarget } from 'mp4-muxer'

// ===== 舞台の寸法（設定から決まる） =====
type Settings = { maxX: number; maxZ: number; showNumbers3d: boolean }
const DEFAULT_SETTINGS: Settings = { maxX: 6, maxZ: 3, showNumbers3d: false }
let activeSettings: Settings = { ...DEFAULT_SETTINGS }
const spacingM = () => 0.9 // バミ間隔は90cmで固定（変わるものではない）
const stageW = () => 2 * activeSettings.maxX * spacingM() // 横幅（m）：0からmaxX番まで両側
const stageD = () => 2 * activeSettings.maxZ * spacingM() // 奥行き（m）

const COLORS = [
  '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594',
  '#0090ff', '#8e4ec6', '#e93d82', '#6e7180', '#a3521f',
  '#3e9b4f', '#7cc7ff', '#b5e048', '#ff8fb2', '#8d6e63', '#5c7cfa',
]

type Pos = { x: number; z: number }
type Preset = { name: string; positions: Pos[] }
type State = {
  dancerCount: number
  formations: Pos[][]
  bench: boolean[][] // フォーメーションごと・人ごとのベンチ（そのフォーメーションでは出ない）
  durations: number[] // フォーメーションごとの長さ（カウント）
  current: number
  settings: Settings
  presets: Preset[] // 自分で保存した並びの型
}

const STORAGE_KEY = 'bamiri3d-v1'

function linePositions(n: number): Pos[] {
  const out: Pos[] = []
  const spacing = n > 1 ? Math.min(1.6, (stageW() - 2) / (n - 1)) : 0
  for (let i = 0; i < n; i++) out.push({ x: (i - (n - 1) / 2) * spacing, z: 0 })
  return out
}

function veePositions(n: number): Pos[] {
  const base = linePositions(n)
  return base.map((p) => ({ x: p.x, z: 0.9 - Math.abs(p.x) * 0.32 }))
}

function defaultState(): State {
  const formations = [linePositions(6), veePositions(6)]
  return {
    dancerCount: 6,
    formations,
    bench: formations.map((f) => f.map(() => false)),
    durations: [8, 8],
    current: 0,
    settings: { ...DEFAULT_SETTINGS },
    presets: [],
  }
}

// ===== ナンバー（プロジェクト）ごとの保存 =====
type ProjectData = Pick<State, 'dancerCount' | 'formations' | 'bench' | 'durations' | 'current'>
type Project = { id: string; name: string; data: ProjectData }
type Store = { projects: Project[]; activeId: string; settings: Settings; presets: Preset[] }

const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36)

function defaultProjectData(): ProjectData {
  const s = defaultState()
  return {
    dancerCount: s.dancerCount,
    formations: s.formations,
    bench: s.bench,
    durations: s.durations,
    current: s.current,
  }
}

function normalizeData(d: ProjectData): ProjectData {
  if (!d.formations?.length || !d.dancerCount) return defaultProjectData()
  if (!Array.isArray(d.durations) || d.durations.length !== d.formations.length) {
    d.durations = d.formations.map(() => 8)
  }
  if (!Array.isArray(d.bench) || d.bench.length !== d.formations.length) {
    d.bench = d.formations.map((f) => f.map(() => false))
  } else {
    d.bench = d.bench.map((row, fi) => {
      const out = (Array.isArray(row) ? row : []).slice(0, d.formations[fi].length).map(Boolean)
      while (out.length < d.formations[fi].length) out.push(false)
      return out
    })
  }
  // 注：ここは clamp の定義より前に実行されるので Math.min/max を使う
  d.current = Math.min(Math.max(d.current || 0, 0), d.formations.length - 1)
  return d
}

function normalizeSettings(s: Settings | undefined): Settings {
  if (!s) return { ...DEFAULT_SETTINGS }
  if ('bamiX' in s) {
    // 旧形式（バミの本数）→ 新形式（0からの最大番号）へ変換
    const old = s as unknown as { bamiX: number; bamiZ: number }
    return { maxX: (old.bamiX - 1) / 2, maxZ: (old.bamiZ - 1) / 2, showNumbers3d: false }
  }
  if (typeof s.showNumbers3d !== 'boolean') s.showNumbers3d = false
  return s
}

function loadStore(): Store {
  const fallback: Store = {
    projects: [{ id: newId(), name: 'ナンバー1', data: defaultProjectData() }],
    activeId: '',
    settings: { ...DEFAULT_SETTINGS },
    presets: [],
  }
  fallback.activeId = fallback.projects[0].id
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Store & State
    if (Array.isArray(parsed.projects) && parsed.projects.length) {
      // 新形式（ナンバー分け）
      parsed.projects.forEach((p) => (p.data = normalizeData(p.data)))
      if (!parsed.projects.some((p) => p.id === parsed.activeId)) {
        parsed.activeId = parsed.projects[0].id
      }
      parsed.settings = normalizeSettings(parsed.settings)
      if (!Array.isArray(parsed.presets)) parsed.presets = []
      return parsed as Store
    }
    if (parsed.formations?.length) {
      // 旧形式（単一データ）→ ナンバー1として引き継ぐ
      const data = normalizeData({
        dancerCount: parsed.dancerCount,
        formations: parsed.formations,
        bench: parsed.bench,
        durations: parsed.durations,
        current: parsed.current,
      })
      const store: Store = {
        projects: [{ id: newId(), name: 'ナンバー1', data }],
        activeId: '',
        settings: normalizeSettings(parsed.settings),
        presets: Array.isArray(parsed.presets) ? parsed.presets : [],
      }
      store.activeId = store.projects[0].id
      return store
    }
    return fallback
  } catch {
    return fallback
  }
}

const store = loadStore()
let projects = store.projects
let activeId = store.activeId
let state: State = {
  ...projects.find((p) => p.id === activeId)!.data,
  settings: store.settings,
  presets: store.presets,
}
activeSettings = state.settings

// 共有リンクで開いた時（見るだけ）の印。この間は自分の保存データを書き換えない
let sharedMode = false

function extractData(s: State): ProjectData {
  return {
    dancerCount: s.dancerCount,
    formations: s.formations,
    bench: s.bench,
    durations: s.durations,
    current: s.current,
  }
}

function saveState() {
  if (sharedMode) return // 共有リンクで見ている間は、自分の保存データを上書きしない
  const active = projects.find((p) => p.id === activeId)
  if (active) active.data = extractData(state)
  const out: Store = {
    projects,
    activeId,
    settings: state.settings,
    presets: state.presets,
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(out))
  } catch {
    // 保存できなくても動作は続ける
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
// スナップはバミ間隔の6分の1（0.15m）。バミの線にも必ず乗れる刻みにする
const snap = (v: number) => {
  const unit = spacingM() / 6
  return Math.round(v / unit) * unit
}

// ===== DOM =====
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const editSection = $('edit-section')
const viewSection = $('view-section')
const modeEditBtn = $<HTMLButtonElement>('mode-edit')
const modeViewBtn = $<HTMLButtonElement>('mode-view')
const tabsEl = $('formation-tabs')
const dancerCountEl = $('dancer-count')
const lenInput = $<HTMLInputElement>('len-input')
const lenInfo = $('len-info')

function startCount(index: number): number {
  let s = 0
  for (let i = 0; i < index; i++) s += state.durations[i] ?? 8
  return s
}

lenInput.addEventListener('change', () => {
  const v = clamp(Math.round(Number(lenInput.value) || 8), 1, 64)
  lenInput.value = String(v)
  state.durations[state.current] = v
  saveState()
  renderTabs()
})
const editorCanvas = $<HTMLCanvasElement>('editor')
const ectx = editorCanvas.getContext('2d')!

// ===== 配置モード（2Dエディタ） =====
let cssW = 0
let cssH = 0
let stagePxH = 0 // 舞台部分の高さ（px）。キャンバスの下部はベンチ
const BENCH_H = 62 // ベンチスペースの高さ（px）
const ppm = () => cssW / stageW() // 1メートルあたりのpx
// 人の丸の半径（px）：マス幅に比例させる（最小7・最大30）。スマホではマス内に収まり、PCでは少し大きくなる
const personR = (cellPx: number) => Math.min(30, Math.max(7, cellPx * 0.3))

// ===== ステージ表示のズーム（ピンチ／ホイール／パン） =====
// 画面px = 基準px × viewScale + (viewTX, viewTY)。ベンチ帯には適用しない。
let viewScale = 1
let viewTX = 0
let viewTY = 0
const VIEW_MAX = 4

function clampView() {
  viewScale = clamp(viewScale, 1, VIEW_MAX)
  viewTX = clamp(viewTX, Math.min(0, cssW * (1 - viewScale)), 0)
  viewTY = clamp(viewTY, Math.min(0, stagePxH * (1 - viewScale)), 0)
}

// 画面上の点（px, py）を動かさずに倍率を変える
function zoomAt(px: number, py: number, next: number) {
  const bx = (px - viewTX) / viewScale
  const by = (py - viewTY) / viewScale
  viewScale = clamp(next, 1, VIEW_MAX)
  viewTX = px - bx * viewScale
  viewTY = py - by * viewScale
  clampView()
}

function resetView() {
  viewScale = 1
  viewTX = 0
  viewTY = 0
}

function toPx(p: Pos) {
  return {
    px: (p.x + stageW() / 2) * ppm() * viewScale + viewTX,
    py: (p.z + stageD() / 2) * ppm() * viewScale + viewTY,
  }
}
function toStage(px: number, py: number): Pos {
  return {
    x: (px - viewTX) / (ppm() * viewScale) - stageW() / 2,
    z: (py - viewTY) / (ppm() * viewScale) - stageD() / 2,
  }
}

// ベンチに入っている人の置き場所（左から詰めて並べる）
function benchSlotPos(i: number): { px: number; py: number } | null {
  if (!state.bench[state.current]?.[i]) return null
  let slot = 0
  for (let k = 0; k < i; k++) if (state.bench[state.current][k]) slot++
  return { px: 92 + slot * 46, py: stagePxH + BENCH_H / 2 }
}

function drawEditor() {
  const dpr = window.devicePixelRatio || 1
  const w = editorCanvas.clientWidth
  if (w === 0) return
  cssW = w
  stagePxH = (w * stageD()) / stageW()
  cssH = stagePxH + BENCH_H
  const pixelW = Math.round(w * dpr)
  const pixelH = Math.round(cssH * dpr)
  if (editorCanvas.width !== pixelW) editorCanvas.width = pixelW
  if (editorCanvas.height !== pixelH) editorCanvas.height = pixelH
  const heightStyle = `${cssH}px`
  if (editorCanvas.style.height !== heightStyle) editorCanvas.style.height = heightStyle
  ectx.setTransform(dpr, 0, 0, dpr, 0, 0)
  clampView()

  // 舞台
  ectx.fillStyle = '#20242e'
  ectx.fillRect(0, 0, cssW, cssH)

  // ズームした舞台がベンチ帯にはみ出さないよう、舞台の矩形でクリップする
  ectx.save()
  ectx.beginPath()
  ectx.rect(0, 0, cssW, stagePxH)
  ectx.clip()

  // グリッド（バミ間隔ごと）
  const sp = spacingM()
  const halfW = stageW() / 2
  const halfD = stageD() / 2
  ectx.strokeStyle = 'rgba(255,255,255,0.13)'
  ectx.lineWidth = 1
  for (let gx = -halfW; gx <= halfW + 0.001; gx += sp) {
    const { px } = toPx({ x: gx, z: 0 })
    ectx.beginPath()
    ectx.moveTo(px, 0)
    ectx.lineTo(px, stagePxH)
    ectx.stroke()
  }
  for (let gz = -halfD; gz <= halfD + 0.001; gz += sp) {
    const { py } = toPx({ x: 0, z: gz })
    ectx.beginPath()
    ectx.moveTo(0, py)
    ectx.lineTo(cssW, py)
    ectx.stroke()
  }
  // ドラッグ中の人がバミの線に乗った時だけ、その線を赤くする
  const onX = new Set<number>()
  const onZ = new Set<number>()
  if (dragging >= 0 && !dragFromBench) {
    const p = state.formations[state.current][dragging]
    if (p) {
      const ix = Math.round(p.x / sp)
      if (Math.abs(p.x - ix * sp) < 0.02) onX.add(ix)
      const iz = Math.round(p.z / sp)
      if (Math.abs(p.z - iz * sp) < 0.02) onZ.add(iz)
    }
  }
  ectx.strokeStyle = 'rgba(255,64,64,0.85)'
  ectx.lineWidth = 2
  onX.forEach((i) => {
    const { px } = toPx({ x: i * sp, z: 0 })
    ectx.beginPath()
    ectx.moveTo(px, 0)
    ectx.lineTo(px, stagePxH)
    ectx.stroke()
  })
  onZ.forEach((j) => {
    const { py } = toPx({ x: 0, z: j * sp })
    ectx.beginPath()
    ectx.moveTo(0, py)
    ectx.lineTo(cssW, py)
    ectx.stroke()
  })
  // センターライン
  const c = toPx({ x: 0, z: 0 })
  ectx.strokeStyle = 'rgba(255,197,61,0.55)'
  ectx.lineWidth = 2
  ectx.beginPath()
  ectx.moveTo(c.px, 0)
  ectx.lineTo(c.px, stagePxH)
  ectx.stroke()
  // 客席側の縁（ズーム時は舞台の手前の辺の位置に付いていく）
  const frontY = toPx({ x: 0, z: halfD }).py
  const backY = toPx({ x: 0, z: -halfD }).py
  ectx.strokeStyle = 'rgba(255,255,255,0.5)'
  ectx.lineWidth = 3
  ectx.beginPath()
  ectx.moveTo(0, frontY - 1)
  ectx.lineTo(cssW, frontY - 1)
  ectx.stroke()

  // バミの数字（客席側の縁）
  ectx.fillStyle = 'rgba(255,255,255,0.65)'
  ectx.font = '11px sans-serif'
  ectx.textAlign = 'center'
  for (let i = -activeSettings.maxX; i <= activeSettings.maxX; i++) {
    const { px } = toPx({ x: i * sp, z: 0 })
    ectx.fillText(String(i), px, frontY - 6)
  }
  ectx.textAlign = 'left'
  ectx.fillText('奥', 6, backY + 14)
  ectx.textAlign = 'right'
  ectx.fillText('客席側', cssW - 6, frontY - 18)
  // 上手・下手（客席から見て左が上手、右が下手）
  ectx.font = '13px sans-serif'
  ectx.fillStyle = 'rgba(255,255,255,0.5)'
  ectx.textAlign = 'left'
  ectx.fillText('上手', 8, (frontY + backY) / 2)
  ectx.textAlign = 'right'
  ectx.fillText('下手', cssW - 8, (frontY + backY) / 2)

  // ここから先はベンチ帯（ズームのクリップは舞台だけに効かせる）
  ectx.restore()

  // ベンチスペース（このフォーメーションでは出ない人の保管場所）
  const draggingToBench = dragging >= 0 && !dragFromBench && dragPoint.py > stagePxH
  ectx.fillStyle = draggingToBench ? '#232833' : '#14161c'
  ectx.fillRect(0, stagePxH, cssW, BENCH_H)
  ectx.strokeStyle = dragging >= 0 && !dragFromBench ? 'rgba(255,197,61,0.9)' : 'rgba(255,255,255,0.25)'
  ectx.lineWidth = dragging >= 0 && !dragFromBench ? 2 : 1
  ectx.beginPath()
  ectx.moveTo(0, stagePxH + 0.5)
  ectx.lineTo(cssW, stagePxH + 0.5)
  ectx.stroke()
  ectx.fillStyle = 'rgba(255,255,255,0.55)'
  ectx.font = '12px sans-serif'
  ectx.textAlign = 'left'
  ectx.textBaseline = 'middle'
  ectx.fillText('ベンチ', 10, stagePxH + BENCH_H / 2)
  if (!state.bench[state.current]?.some(Boolean)) {
    ectx.fillStyle = 'rgba(255,255,255,0.32)'
    ectx.fillText('ここにドラッグすると、このフォーメーションではお休み', 92, stagePxH + BENCH_H / 2)
  }
  ectx.textBaseline = 'alphabetic'

  // 人の丸の大きさ（画面上のマス幅に比例。ズーム時もマスに付いていく。ベンチはスロット間隔46pxに収まるよう別途抑える）
  const pr = personR(ppm() * viewScale * spacingM())
  const pfont = `bold ${Math.round(pr * 1.1)}px sans-serif`
  const benchPr = Math.min(pr, 21)
  const benchPfont = `bold ${Math.round(benchPr * 1.1)}px sans-serif`

  // ゴーストとダンサーは舞台の矩形の中だけに描く（ズームでベンチ帯に流れ込まないように）
  ectx.save()
  ectx.beginPath()
  ectx.rect(0, 0, cssW, stagePxH)
  ectx.clip()

  // 1つ前のフォーメーションを影（ゴースト）で表示する（人をつかんでいる間だけ）
  if (state.current > 0 && dragging >= 0) {
    const prev = state.formations[state.current - 1]
    // 選択中の人だけ、前の位置と今の位置を薄い線でつなぐ
    if (
      selectedDancer >= 0 &&
      !dragFromBench &&
      !state.bench[state.current - 1]?.[selectedDancer] &&
      prev[selectedDancer] &&
      state.formations[state.current][selectedDancer]
    ) {
      const a = toPx(prev[selectedDancer])
      const b = toPx(state.formations[state.current][selectedDancer])
      ectx.strokeStyle = 'rgba(255,255,255,0.3)'
      ectx.lineWidth = 1.5
      ectx.setLineDash([3, 4])
      ectx.beginPath()
      ectx.moveTo(a.px, a.py)
      ectx.lineTo(b.px, b.py)
      ectx.stroke()
      ectx.setLineDash([])
    }
    prev.forEach((p, i) => {
      if (state.bench[state.current - 1]?.[i]) return // 前のフォーメーションでベンチだった人は影も出さない
      const { px, py } = toPx(p)
      ectx.beginPath()
      ectx.arc(px, py, pr, 0, Math.PI * 2)
      ectx.globalAlpha = 0.22
      ectx.fillStyle = COLORS[i % COLORS.length]
      ectx.fill()
      ectx.globalAlpha = 1
      ectx.lineWidth = 1.5
      ectx.strokeStyle = 'rgba(255,255,255,0.45)'
      ectx.setLineDash([4, 3])
      ectx.stroke()
      ectx.setLineDash([])
      ectx.fillStyle = 'rgba(255,255,255,0.55)'
      ectx.font = pfont
      ectx.textAlign = 'center'
      ectx.textBaseline = 'middle'
      ectx.fillText(String(i + 1), px, py)
      ectx.textBaseline = 'alphabetic'
    })
  }

  // ダンサー（舞台の上）
  const formation = state.formations[state.current]
  formation.forEach((p, i) => {
    if (state.bench[state.current]?.[i]) return // ベンチの人は下のスペースに描く
    if ((dragFromBench || draggingToBench) && i === dragging) return // つかんでいる人は必要に応じてポインタ位置に描く
    const { px, py } = toPx(p)
    ectx.beginPath()
    ectx.arc(px, py, pr, 0, Math.PI * 2)
    ectx.fillStyle = COLORS[i % COLORS.length]
    ectx.fill()
    ectx.lineWidth = 2
    ectx.strokeStyle = i === selectedDancer ? '#fff' : 'rgba(0,0,0,0.35)'
    ectx.stroke()
    ectx.fillStyle = '#fff'
    ectx.font = pfont
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillText(String(i + 1), px, py)
    ectx.textBaseline = 'alphabetic'
  })

  ectx.restore()

  // ベンチの人
  formation.forEach((_, i) => {
    if (!state.bench[state.current]?.[i]) return
    if (dragFromBench && i === dragging) return
    const s = benchSlotPos(i)
    if (!s) return
    ectx.beginPath()
    ectx.arc(s.px, s.py, benchPr, 0, Math.PI * 2)
    ectx.fillStyle = COLORS[i % COLORS.length]
    ectx.fill()
    ectx.lineWidth = 2
    ectx.strokeStyle = 'rgba(0,0,0,0.35)'
    ectx.stroke()
    ectx.fillStyle = '#fff'
    ectx.font = benchPfont
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillText(String(i + 1), s.px, s.py)
    ectx.textBaseline = 'alphabetic'
  })

  // ベンチへ移動中の人とベンチからつかんでいる人はポインタ位置に描く
  if ((dragFromBench || draggingToBench) && dragging >= 0) {
    ectx.beginPath()
    ectx.arc(dragPoint.px, dragPoint.py, pr, 0, Math.PI * 2)
    ectx.fillStyle = COLORS[dragging % COLORS.length]
    ectx.fill()
    ectx.lineWidth = 2
    ectx.strokeStyle = '#fff'
    ectx.stroke()
    ectx.fillStyle = '#fff'
    ectx.font = pfont
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillText(String(dragging + 1), dragPoint.px, dragPoint.py)
    ectx.textBaseline = 'alphabetic'
  }
}

let selectedDancer = -1
let dragging = -1
let dragFromBench = false
let dragPoint = { px: 0, py: 0 }

function editorPos(e: PointerEvent): { px: number; py: number } {
  const rect = editorCanvas.getBoundingClientRect()
  return {
    px: ((e.clientX - rect.left) * editorCanvas.clientWidth) / rect.width,
    py: ((e.clientY - rect.top) * editorCanvas.clientHeight) / rect.height,
  }
}

// ===== ポインタ操作（ドラッグ配置／ピンチズーム／パン／ダブルタップ） =====
const activePointers = new Map<number, { px: number; py: number }>()
let pinchState: { d0: number; s0: number; bx: number; by: number } | null = null
let panState: { sx: number; sy: number; tx0: number; ty0: number } | null = null
let gestureLock = false // ピンチを始めたら、指が全部離れるまで配置ドラッグをしない
let lastTap = { t: 0, px: 0, py: 0 }
let lastDownHitDancer = false

editorCanvas.addEventListener('pointerdown', (e) => {
  if (sharedMode) return // 共有リンクで見ている時は、人を動かせない
  const pos = editorPos(e)
  try {
    editorCanvas.setPointerCapture(e.pointerId)
  } catch {
    // キャプチャできなくても操作は続ける
  }
  activePointers.set(e.pointerId, pos)
  if (activePointers.size === 2) {
    // 2本目が触れたらピンチ開始。配置ドラッグは取り消す
    dragging = -1
    dragFromBench = false
    panState = null
    gestureLock = true
    const [a, b] = [...activePointers.values()]
    pinchState = {
      d0: Math.max(1, Math.hypot(a.px - b.px, a.py - b.py)),
      s0: viewScale,
      bx: ((a.px + b.px) / 2 - viewTX) / viewScale,
      by: ((a.py + b.py) / 2 - viewTY) / viewScale,
    }
    editorCanvas.style.cursor = 'grabbing'
    drawEditor()
    return
  }
  if (activePointers.size > 2 || gestureLock) return
  const { px, py } = pos
  const formation = state.formations[state.current]
  dragging = -1
  dragFromBench = false
  // 当たり判定は画面上のバミ間隔（px）の約0.45倍。最低22px・最大34pxに収める
  const hitR = Math.min(34, Math.max(22, ppm() * viewScale * spacingM() * 0.45))
  // ベンチはスロット間隔46pxの半分（23px）を超えないよう抑える
  const benchHitR = Math.min(hitR, 22)
  // ベンチの人を先に判定する（半径内で中心が最も近い人を選ぶ）
  let bestD = Infinity
  for (let i = 0; i < formation.length; i++) {
    const s = benchSlotPos(i)
    if (!s) continue
    const d = Math.hypot(s.px - px, s.py - py)
    if (d <= benchHitR && d < bestD) {
      bestD = d
      dragging = i
      dragFromBench = true
    }
  }
  if (dragging < 0) {
    bestD = Infinity
    for (let i = 0; i < formation.length; i++) {
      if (state.bench[state.current]?.[i]) continue
      const p = toPx(formation[i])
      const d = Math.hypot(p.px - px, p.py - py)
      if (d <= hitR && d < bestD) {
        bestD = d
        dragging = i
      }
    }
  }
  selectedDancer = dragging
  dragPoint = { px, py }
  lastDownHitDancer = dragging >= 0
  if (dragging >= 0) {
    editorCanvas.style.cursor = 'grabbing'
  } else if (py <= stagePxH) {
    // ステージの空き地：ダブルタップで等倍に戻す。それ以外はパンの開始点にする
    const now = performance.now()
    if (now - lastTap.t < 320 && Math.hypot(px - lastTap.px, py - lastTap.py) < 40) {
      resetView()
      lastTap = { t: 0, px: 0, py: 0 }
    } else {
      lastTap = { t: now, px, py }
      if (viewScale > 1) panState = { sx: px, sy: py, tx0: viewTX, ty0: viewTY }
    }
  }
  drawEditor()
})

editorCanvas.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, editorPos(e))
  if (pinchState && activePointers.size >= 2) {
    const [a, b] = [...activePointers.values()]
    const d = Math.hypot(a.px - b.px, a.py - b.py)
    viewScale = clamp(pinchState.s0 * (d / pinchState.d0), 1, VIEW_MAX)
    viewTX = (a.px + b.px) / 2 - pinchState.bx * viewScale
    viewTY = (a.py + b.py) / 2 - pinchState.by * viewScale
    clampView()
    drawEditor()
    return
  }
  if (dragging >= 0) {
    const { px, py } = editorPos(e)
    dragPoint = { px, py }
    if (!dragFromBench) {
      const s = toStage(px, py)
      state.formations[state.current][dragging] = {
        x: clamp(snap(s.x), -stageW() / 2 + 0.3, stageW() / 2 - 0.3),
        z: clamp(snap(s.z), -stageD() / 2 + 0.3, stageD() / 2 - 0.3),
      }
    }
    drawEditor()
    return
  }
  if (panState) {
    const { px, py } = editorPos(e)
    viewTX = panState.tx0 + (px - panState.sx)
    viewTY = panState.ty0 + (py - panState.sy)
    clampView()
    drawEditor()
  }
})

const endDrag = (e?: PointerEvent) => {
  if (dragging >= 0) {
    const py = e ? editorPos(e).py : dragPoint.py
    if (dragFromBench) {
      // ベンチから舞台に離したら出場、ベンチ内で離したらそのまま
      if (py <= stagePxH) {
        const s = toStage(dragPoint.px, dragPoint.py)
        state.formations[state.current][dragging] = {
          x: clamp(snap(s.x), -stageW() / 2 + 0.3, stageW() / 2 - 0.3),
          z: clamp(snap(s.z), -stageD() / 2 + 0.3, stageD() / 2 - 0.3),
        }
        state.bench[state.current][dragging] = false
      }
    } else if (py > stagePxH) {
      // 舞台からベンチに離したら、このフォーメーションではお休み
      state.bench[state.current][dragging] = true
    }
    saveState()
  }
  dragging = -1
  dragFromBench = false
  editorCanvas.style.cursor = 'grab'
  drawEditor() // 離した瞬間に赤い線を消す
}
const endPointer = (e: PointerEvent) => {
  const wasPinch = pinchState !== null
  activePointers.delete(e.pointerId)
  if (activePointers.size < 2) pinchState = null
  if (activePointers.size === 0) {
    gestureLock = false
    panState = null
  }
  if (wasPinch) {
    // ピンチの指を離した時は、配置の確定はしない
    editorCanvas.style.cursor = 'grab'
    drawEditor()
    return
  }
  endDrag(e)
}
editorCanvas.addEventListener('pointerup', endPointer)
editorCanvas.addEventListener('pointercancel', endPointer)

// デスクトップ：ホイールでポインタの位置を中心に拡大・縮小
editorCanvas.addEventListener(
  'wheel',
  (e) => {
    if (sharedMode) return
    e.preventDefault()
    const rect = editorCanvas.getBoundingClientRect()
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, viewScale * (e.deltaY < 0 ? 1.12 : 1 / 1.12))
    drawEditor()
  },
  { passive: false },
)

// ダブルクリックでも等倍に戻す（人をつかんだ直後の誤爆は避ける）
editorCanvas.addEventListener('dblclick', () => {
  if (sharedMode || lastDownHitDancer) return
  resetView()
  drawEditor()
})

// ===== フォーメーション／人数の操作 =====
function renderTabs() {
  tabsEl.innerHTML = ''
  state.formations.forEach((_, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'fcard'
    if (i === state.current) b.classList.add('active')
    const num = document.createElement('span')
    num.className = 'fc-num'
    num.textContent = String(i + 1)
    const info = document.createElement('span')
    info.className = 'fc-info'
    info.textContent = `${state.durations[i] ?? 8}カウント`
    b.append(num, info)
    b.addEventListener('click', () => {
      state.current = i
      selectedDancer = -1
      saveState()
      renderTabs()
      drawEditor()
    })
    tabsEl.appendChild(b)
  })
  dancerCountEl.textContent = `${state.dancerCount}人`
  lenInput.value = String(state.durations[state.current] ?? 8)
  lenInfo.textContent = `開始 ${startCount(state.current) + 1}カウント目`
}

$('formation-add').addEventListener('click', () => {
  const last = state.formations[state.formations.length - 1]
  state.formations.push(last.map((p) => ({ ...p })))
  state.bench.push([...(state.bench[state.bench.length - 1] ?? last.map(() => false))])
  state.durations.push(8)
  state.current = state.formations.length - 1
  saveState()
  renderTabs()
  drawEditor()
})

$('formation-remove').addEventListener('click', () => {
  if (state.formations.length <= 1) return
  state.formations.splice(state.current, 1)
  state.bench.splice(state.current, 1)
  state.durations.splice(state.current, 1)
  state.current = Math.max(0, state.current - 1)
  saveState()
  renderTabs()
  drawEditor()
})

$('dancer-add').addEventListener('click', () => {
  if (state.dancerCount >= 16) return
  state.dancerCount++
  state.formations.forEach((f, fi) => {
    f.push({ x: (fi % 2 === 0 ? -1 : 1) * (state.dancerCount % 3), z: fi % 2 === 0 ? -1 : 1 })
  })
  state.bench.forEach((b) => b.push(false))
  saveState()
  renderTabs()
  drawEditor()
})

$('dancer-remove').addEventListener('click', () => {
  if (state.dancerCount <= 1) return
  state.dancerCount--
  state.formations.forEach((f) => f.pop())
  state.bench.forEach((b) => b.pop())
  if (selectedDancer >= state.dancerCount) selectedDancer = -1
  saveState()
  renderTabs()
  drawEditor()
})

function applyPreset(kind: string) {
  const n = state.dancerCount
  let positions: Pos[]
  if (kind === 'line') positions = linePositions(n)
  else if (kind === 'vee') positions = veePositions(n)
  else if (kind === 'circle') {
    positions = []
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2
      positions.push({ x: Math.cos(a) * 1.9, z: Math.sin(a) * 1.4 })
    }
  } else {
    // バラけ（決まった散らばり方）
    const seeds = [0.7, 2.3, 4.1, 1.2, 3.6, 5.0, 0.3, 2.8, 4.6, 1.7, 3.1, 5.5, 0.9, 2.0, 4.9, 3.9]
    positions = []
    for (let i = 0; i < n; i++) {
      positions.push({
        x: clamp(Math.sin(seeds[i] * 3.7) * 4.6, -5.4, 5.4),
        z: clamp(Math.cos(seeds[i] * 2.9) * 2.2, -2.5, 2.5),
      })
    }
  }
  state.formations[state.current] = positions
  state.bench[state.current] = positions.map(() => false) // 型を当てたら全員出場
  saveState()
  drawEditor()
}

document.querySelectorAll<HTMLButtonElement>('.preset').forEach((b) => {
  b.addEventListener('click', () => applyPreset(b.dataset.preset!))
})

// ===== カスタム型（自分で保存する並び） =====
const customPresetsEl = $('custom-presets')
const presetSaveOpen = $<HTMLButtonElement>('preset-save-open')
const presetSaveForm = $('preset-save-form')
const presetNameInput = $<HTMLInputElement>('preset-name')

function renderCustomPresets() {
  customPresetsEl.innerHTML = ''
  state.presets.forEach((preset, idx) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = `${preset.name}（${preset.positions.length}人）`
    b.addEventListener('click', () => {
      const cur = state.formations[state.current]
      preset.positions.forEach((p, i) => {
        if (i < cur.length) {
          cur[i] = { ...p }
          state.bench[state.current][i] = false // 型を当てた人は出場
        }
      })
      saveState()
      drawEditor()
    })
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'preset-del'
    del.textContent = '✕'
    del.title = `${preset.name}を削除`
    del.addEventListener('click', () => {
      state.presets.splice(idx, 1)
      saveState()
      renderCustomPresets()
    })
    customPresetsEl.appendChild(b)
    customPresetsEl.appendChild(del)
  })
}

presetSaveOpen.addEventListener('click', () => {
  presetSaveForm.hidden = false
  presetSaveOpen.hidden = true
  presetNameInput.focus()
})
$('preset-cancel').addEventListener('click', () => {
  presetSaveForm.hidden = true
  presetSaveOpen.hidden = false
})
$('preset-save').addEventListener('click', () => {
  const name = presetNameInput.value.trim() || `型${state.presets.length + 1}`
  state.presets.push({
    name,
    positions: state.formations[state.current].map((p) => ({ ...p })),
  })
  presetNameInput.value = ''
  presetSaveForm.hidden = true
  presetSaveOpen.hidden = false
  saveState()
  renderCustomPresets()
})

// ===== メニュー（☰）と設定 =====
const menuBtn = $<HTMLButtonElement>('menu-btn')
const menuPanel = $('menu-panel')
const menuOverlay = $('menu-overlay')
const settingsPanel = $('settings-panel')

function setMenu(open: boolean) {
  menuPanel.hidden = !open
  menuOverlay.hidden = !open
}

menuBtn.addEventListener('click', () => setMenu(menuPanel.hidden))
$('menu-close').addEventListener('click', () => setMenu(false))
menuOverlay.addEventListener('click', () => setMenu(false))
$('settings-open').addEventListener('click', () => {
  setMenu(false)
  settingsPanel.hidden = false
})
$('settings-close').addEventListener('click', () => {
  settingsPanel.hidden = true
})
const setBamiX = $<HTMLInputElement>('set-bami-x')
const setBamiZ = $<HTMLInputElement>('set-bami-z')
const setShowNumbers = $<HTMLInputElement>('set-show-numbers')

function syncSettingsInputs() {
  setBamiX.value = String(state.settings.maxX)
  setBamiZ.value = String(state.settings.maxZ)
  setShowNumbers.checked = state.settings.showNumbers3d
}

function applySettings() {
  state.settings.maxX = clamp(Math.round(Number(setBamiX.value) || 6), 1, 15)
  state.settings.maxZ = clamp(Math.round(Number(setBamiZ.value) || 3), 1, 8)
  activeSettings = state.settings
  syncSettingsInputs()
  saveState()
  if (!editSection.hidden) drawEditor()
}
;[setBamiX, setBamiZ].forEach((el) => el.addEventListener('change', applySettings))

setShowNumbers.addEventListener('change', () => {
  state.settings.showNumbers3d = setShowNumbers.checked
  saveState()
  applyNumberVisibility()
})

// ===== ナンバーの切り替え・追加・削除 =====
const projectSelect = $<HTMLSelectElement>('project-select')
const projectAddOpen = $<HTMLButtonElement>('project-add-open')
const projectAddForm = $('project-add-form')
const projectNameInput = $<HTMLInputElement>('project-name')

function renderProjects() {
  projectSelect.innerHTML = ''
  projects.forEach((p) => {
    const opt = document.createElement('option')
    opt.value = p.id
    opt.textContent = p.name
    projectSelect.appendChild(opt)
  })
  projectSelect.value = activeId
}

function switchProject(id: string) {
  saveState() // 今のナンバーの状態を先に保存してから切り替える
  const p = projects.find((x) => x.id === id)
  if (!p) return
  activeId = id
  state = { ...p.data, settings: state.settings, presets: state.presets }
  playCount = 0
  saveState()
  renderProjects()
  renderTabs()
  drawEditor()
}

projectSelect.addEventListener('change', () => switchProject(projectSelect.value))
projectAddOpen.addEventListener('click', () => {
  projectAddForm.hidden = false
  projectAddOpen.hidden = true
  projectNameInput.focus()
})
$('project-add-cancel').addEventListener('click', () => {
  projectAddForm.hidden = true
  projectAddOpen.hidden = false
})
$('project-add').addEventListener('click', () => {
  const name = projectNameInput.value.trim() || `ナンバー${projects.length + 1}`
  const p: Project = { id: newId(), name, data: defaultProjectData() }
  projects.push(p)
  projectNameInput.value = ''
  projectAddForm.hidden = true
  projectAddOpen.hidden = false
  switchProject(p.id)
})
$('project-remove').addEventListener('click', () => {
  projects = projects.filter((p) => p.id !== activeId)
  if (!projects.length) {
    projects.push({ id: newId(), name: 'ナンバー1', data: defaultProjectData() })
  }
  const first = projects[0]
  activeId = first.id
  state = { ...first.data, settings: state.settings, presets: state.presets }
  playCount = 0
  saveState()
  renderProjects()
  renderTabs()
  drawEditor()
})

// ===== データの書き出し・読み込み =====
$('export-btn').addEventListener('click', () => {
  saveState()
  const raw = localStorage.getItem(STORAGE_KEY) ?? ''
  const blob = new Blob([raw], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'mark1-data.json'
  a.click()
  URL.revokeObjectURL(a.href)
})
const importFile = $<HTMLInputElement>('import-file')
$('import-btn').addEventListener('click', () => importFile.click())
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0]
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text()) as Store
    if (Array.isArray(parsed.projects) && parsed.projects.length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
      location.reload()
    }
  } catch {
    // 読めないファイルは無視する
  }
  importFile.value = ''
})

// ===== 閲覧モード（3D） =====
const viewerEl = $('viewer')
const playBtn = $<HTMLButtonElement>('play-btn')
const loopCheck = $<HTMLInputElement>('loop-check')
const bpmInput = $<HTMLInputElement>('bpm-input')
const travelInput = $<HTMLInputElement>('travel-input')
const travelLabel = $('travel-label')
let travelCounts = 1 // 次のフォーメーションへの移動にかけるカウント数（基本1カウント）

travelInput.addEventListener('input', () => {
  travelCounts = clamp(Math.round(Number(travelInput.value) || 1), 1, 16)
  travelLabel.textContent = `${travelCounts}カウントで移動`
  applyPositions()
})

// ===== 音源（曲同期） =====
const audioBtn = $<HTMLButtonElement>('audio-btn')
const audioFile = $<HTMLInputElement>('audio-file')
const audioName = $('audio-name')
const offsetInput = $<HTMLInputElement>('offset-input')
const countLabel = $('count-label')
const audio = new Audio()
let hasAudio = false

const currentBpm = () => clamp(Number(bpmInput.value) || 120, 40, 240)
const offsetSec = () => Number(offsetInput.value) || 0

// 曲の再生位置（秒）→ カウントへの変換
function timeToCount(sec: number): number {
  const counts = ((sec - offsetSec()) * currentBpm()) / 60
  return clamp(counts, 0, totalCounts())
}

audioBtn.addEventListener('click', () => audioFile.click())
audioFile.addEventListener('change', () => {
  const file = audioFile.files?.[0]
  if (!file) return
  audio.src = URL.createObjectURL(file)
  hasAudio = true
  audioName.textContent = file.name
  playing = false
  playBtn.textContent = '▶ 再生'
  playCount = 0
  applyPositions()
})
offsetInput.addEventListener('input', () => {
  if (hasAudio) {
    playCount = timeToCount(audio.currentTime)
    applyPositions()
  }
})
audio.addEventListener('ended', () => {
  if (!loopCheck.checked) {
    playing = false
    playBtn.textContent = '▶ 再生'
  }
})
const scrub = $<HTMLInputElement>('scrub')
const nowLabel = $('now-label')

// ===== 閲覧用2Dビュー（真上からの配置図。見るだけ。通常モード・共有モード共通） =====
const viewer2dWrap = $('viewer-2d-wrap')
const viewer2dCanvas = $<HTMLCanvasElement>('viewer-2d')
const vctx = viewer2dCanvas.getContext('2d')!
const viewerTabsEl = $('viewer-tabs')
const viewMode3dBtn = $<HTMLButtonElement>('view-mode-3d')
const viewMode2dBtn = $<HTMLButtonElement>('view-mode-2d')
let viewerView: '3d' | '2d' = '3d'

function drawViewer2D() {
  const dpr = window.devicePixelRatio || 1
  const w = viewer2dCanvas.clientWidth
  if (w === 0) return
  const ppmV = w / stageW()
  const sH = (w * stageD()) / stageW()
  const h = sH + BENCH_H
  viewer2dCanvas.width = Math.round(w * dpr)
  viewer2dCanvas.height = Math.round(h * dpr)
  viewer2dCanvas.style.height = `${h}px`
  vctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const px = (p: Pos) => ({ px: (p.x + stageW() / 2) * ppmV, py: (p.z + stageD() / 2) * ppmV })
  // 人の丸の大きさ（配置画面と同じくマス幅に比例。ベンチはスロット間隔46pxに収める）
  const prV = personR(ppmV * spacingM())
  const benchPrV = Math.min(prV, 21)

  // 舞台（配置画面と同じ見た目）
  vctx.fillStyle = '#20242e'
  vctx.fillRect(0, 0, w, h)
  const sp = spacingM()
  const halfW = stageW() / 2
  const halfD = stageD() / 2
  vctx.strokeStyle = 'rgba(255,255,255,0.13)'
  vctx.lineWidth = 1
  for (let gx = -halfW; gx <= halfW + 0.001; gx += sp) {
    const q = px({ x: gx, z: 0 })
    vctx.beginPath()
    vctx.moveTo(q.px, 0)
    vctx.lineTo(q.px, sH)
    vctx.stroke()
  }
  for (let gz = -halfD; gz <= halfD + 0.001; gz += sp) {
    const q = px({ x: 0, z: gz })
    vctx.beginPath()
    vctx.moveTo(0, q.py)
    vctx.lineTo(w, q.py)
    vctx.stroke()
  }
  const c = px({ x: 0, z: 0 })
  vctx.strokeStyle = 'rgba(255,197,61,0.55)'
  vctx.lineWidth = 2
  vctx.beginPath()
  vctx.moveTo(c.px, 0)
  vctx.lineTo(c.px, sH)
  vctx.stroke()
  vctx.strokeStyle = 'rgba(255,255,255,0.5)'
  vctx.lineWidth = 3
  vctx.beginPath()
  vctx.moveTo(0, sH - 1)
  vctx.lineTo(w, sH - 1)
  vctx.stroke()
  vctx.fillStyle = 'rgba(255,255,255,0.65)'
  vctx.font = '11px sans-serif'
  vctx.textAlign = 'center'
  for (let i = -activeSettings.maxX; i <= activeSettings.maxX; i++) {
    const q = px({ x: i * sp, z: 0 })
    vctx.fillText(String(i), q.px, sH - 6)
  }
  vctx.textAlign = 'left'
  vctx.fillText('奥', 6, 14)
  vctx.textAlign = 'right'
  vctx.fillText('客席側', w - 6, sH - 18)
  vctx.font = '13px sans-serif'
  vctx.fillStyle = 'rgba(255,255,255,0.5)'
  vctx.textAlign = 'left'
  vctx.fillText('上手', 8, sH / 2)
  vctx.textAlign = 'right'
  vctx.fillText('下手', w - 8, sH / 2)

  // ベンチスペース
  vctx.fillStyle = '#14161c'
  vctx.fillRect(0, sH, w, BENCH_H)
  vctx.strokeStyle = 'rgba(255,255,255,0.25)'
  vctx.lineWidth = 1
  vctx.beginPath()
  vctx.moveTo(0, sH + 0.5)
  vctx.lineTo(w, sH + 0.5)
  vctx.stroke()
  vctx.fillStyle = 'rgba(255,255,255,0.55)'
  vctx.font = '12px sans-serif'
  vctx.textAlign = 'left'
  vctx.textBaseline = 'middle'
  vctx.fillText('ベンチ', 10, sH + BENCH_H / 2)
  const benchRow = state.bench[state.current] ?? []
  if (!benchRow.some(Boolean)) {
    vctx.fillStyle = 'rgba(255,255,255,0.32)'
    vctx.fillText('このフォーメーションでは全員出ています', 92, sH + BENCH_H / 2)
  }
  vctx.textBaseline = 'alphabetic'

  // 人（舞台の上と、ベンチの中）
  const formation = state.formations[state.current] ?? []
  const drawPerson = (cx: number, cy: number, i: number, r: number) => {
    vctx.beginPath()
    vctx.arc(cx, cy, r, 0, Math.PI * 2)
    vctx.fillStyle = COLORS[i % COLORS.length]
    vctx.fill()
    vctx.lineWidth = 2
    vctx.strokeStyle = 'rgba(0,0,0,0.35)'
    vctx.stroke()
    vctx.fillStyle = '#fff'
    vctx.font = `bold ${Math.round(r * 1.1)}px sans-serif`
    vctx.textAlign = 'center'
    vctx.textBaseline = 'middle'
    vctx.fillText(String(i + 1), cx, cy)
    vctx.textBaseline = 'alphabetic'
  }
  formation.forEach((p, i) => {
    if (benchRow[i]) return
    const q = px(p)
    drawPerson(q.px, q.py, i, prV)
  })
  let slot = 0
  formation.forEach((_, i) => {
    if (!benchRow[i]) return
    drawPerson(92 + slot * 46, sH + BENCH_H / 2, i, benchPrV)
    slot++
  })
}

function renderViewerTabs() {
  viewerTabsEl.innerHTML = ''
  state.formations.forEach((_, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = String(i + 1)
    if (i === state.current) b.classList.add('active')
    b.addEventListener('click', () => {
      state.current = i
      playCount = startCount(i)
      saveState()
      applyPositions()
      renderViewerTabs()
      drawViewer2D()
    })
    viewerTabsEl.appendChild(b)
  })
}

function setViewerView(v: '3d' | '2d') {
  viewerView = v
  viewMode3dBtn.classList.toggle('active', v === '3d')
  viewMode2dBtn.classList.toggle('active', v === '2d')
  if (v === '2d') {
    viewerEl.hidden = true
    viewer2dWrap.hidden = false
    // 今見ているフォーメーションに合わせて開く
    state.current = blockAt(clamp(playCount, 0, totalCounts())).index
    renderViewerTabs()
    drawViewer2D()
  } else {
    viewer2dWrap.hidden = true
    viewerEl.hidden = false
    resizeViewer()
    applyPositions()
  }
}
viewMode3dBtn.addEventListener('click', () => setViewerView('3d'))
viewMode2dBtn.addEventListener('click', () => setViewerView('2d'))

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let dancerGroups: THREE.Group[] = []
let numberSprites: THREE.Sprite[] = []

function applyNumberVisibility() {
  numberSprites.forEach((s) => (s.visible = state.settings.showNumbers3d))
  needsRender = true
}
let playCount = 0 // 再生位置（カウント単位）
let playing = false
let lastTime = 0
let exportingActive = false // 高速書き出し中（animate側の描画を止めるための印）
let needsRender = true
let lastNowLabel = ''
let lastCountLabel = ''
let lastScrubValue = ''

function makeFloorTexture(): THREE.CanvasTexture {
  const W = stageW()
  const D = stageD()
  const sp = spacingM()
  const cv = document.createElement('canvas')
  cv.width = 1024
  cv.height = Math.round((1024 * D) / W)
  const g = cv.getContext('2d')!
  const H = cv.height
  g.fillStyle = '#23262f'
  g.fillRect(0, 0, 1024, H)
  const sx = 1024 / W
  const sz = H / D
  g.strokeStyle = 'rgba(255,255,255,0.14)'
  g.lineWidth = 1
  for (let gx = -W / 2; gx <= W / 2 + 0.001; gx += sp) {
    g.beginPath()
    g.moveTo((gx + W / 2) * sx, 0)
    g.lineTo((gx + W / 2) * sx, H)
    g.stroke()
  }
  for (let gz = -D / 2; gz <= D / 2 + 0.001; gz += sp) {
    g.beginPath()
    g.moveTo(0, (gz + D / 2) * sz)
    g.lineTo(1024, (gz + D / 2) * sz)
    g.stroke()
  }
  g.strokeStyle = 'rgba(255,197,61,0.6)'
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(512, 0)
  g.lineTo(512, H)
  g.stroke()
  g.fillStyle = 'rgba(255,255,255,0.7)'
  g.font = '22px sans-serif'
  g.textAlign = 'center'
  for (let i = -activeSettings.maxX; i <= activeSettings.maxX; i++) {
    g.fillText(String(i), (i * sp + W / 2) * sx, H - 10)
  }
  // 上手・下手（客席から見て左が上手、右が下手）
  g.fillStyle = 'rgba(255,255,255,0.45)'
  g.font = '30px sans-serif'
  g.textAlign = 'left'
  g.fillText('上手', 14, H / 2 + 10)
  g.textAlign = 'right'
  g.fillText('下手', 1010, H / 2 + 10)
  const tex = new THREE.CanvasTexture(cv)
  tex.anisotropy = 4
  return tex
}

function makeNumberSprite(n: number, color: string): THREE.Sprite {
  const cv = document.createElement('canvas')
  cv.width = 128
  cv.height = 128
  const g = cv.getContext('2d')!
  g.beginPath()
  g.arc(64, 64, 52, 0, Math.PI * 2)
  g.fillStyle = color
  g.fill()
  g.lineWidth = 6
  g.strokeStyle = 'rgba(255,255,255,0.9)'
  g.stroke()
  g.fillStyle = '#fff'
  g.font = 'bold 62px sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(String(n), 64, 68)
  const tex = new THREE.CanvasTexture(cv)
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(0.5, 0.5, 1)
  return sprite
}

function buildViewer() {
  renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  viewerEl.appendChild(renderer.domElement)

  scene = new THREE.Scene()
  scene.background = new THREE.Color('#14161c')

  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200)
  camera.position.set(0, 6.5, 11.5)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 0.8, 0)
  controls.maxPolarAngle = Math.PI * 0.55
  controls.minDistance = 3
  controls.maxDistance = 30
  controls.addEventListener('change', () => {
    needsRender = true
  })

  scene.add(new THREE.HemisphereLight(0xffffff, 0x334, 0.9))
  const dir = new THREE.DirectionalLight(0xffffff, 1.6)
  dir.position.set(4, 9, 6)
  scene.add(dir)

  rebuildStage()

  // 舞台の外側（客席側の暗がり）
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ color: '#101218', roughness: 1 }),
  )
  outer.rotation.x = -Math.PI / 2
  outer.position.y = -0.02
  scene.add(outer)

  rebuildDancers()
  resizeViewer()
  lastTime = performance.now()
  renderer.setAnimationLoop(animate)
}

let floorMesh: THREE.Mesh | null = null
function rebuildStage() {
  if (!scene) return
  if (floorMesh) {
    scene.remove(floorMesh)
    floorMesh.geometry.dispose()
    ;(floorMesh.material as THREE.Material).dispose()
  }
  floorMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(stageW(), stageD()),
    new THREE.MeshStandardMaterial({ map: makeFloorTexture(), roughness: 0.95 }),
  )
  floorMesh.rotation.x = -Math.PI / 2
  scene.add(floorMesh)
}

function rebuildDancers() {
  if (!scene) return
  dancerGroups.forEach((gr) => scene!.remove(gr))
  dancerGroups = []
  numberSprites = []
  for (let i = 0; i < state.dancerCount; i++) {
    const color = COLORS[i % COLORS.length]
    const group = new THREE.Group()
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.17, 1.1, 6, 14),
      new THREE.MeshStandardMaterial({ color, roughness: 0.6 }),
    )
    body.position.y = 0.72
    group.add(body)
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 18, 14),
      new THREE.MeshStandardMaterial({ color: '#e8c39e', roughness: 0.7 }),
    )
    head.position.y = 1.58
    group.add(head)
    const num = makeNumberSprite(i + 1, color)
    num.position.y = 2.0
    num.visible = state.settings.showNumbers3d
    group.add(num)
    numberSprites.push(num)
    scene.add(group)
    dancerGroups.push(group)
  }
  applyPositions()
}

function totalCounts(): number {
  return state.durations.reduce((a, b) => a + (b || 8), 0)
}

// カウント位置が属するフォーメーションの区間と、その中での経過カウントを返す
function blockAt(count: number): { index: number; local: number } {
  let rest = count
  for (let i = 0; i < state.formations.length; i++) {
    const len = state.durations[i] ?? 8
    if (rest < len || i === state.formations.length - 1) {
      return { index: i, local: clamp(rest, 0, len) }
    }
    rest -= len
  }
  return { index: 0, local: 0 }
}

// ベンチの人の待機場所（3Dでは下手の袖に並ぶ）
const wingPos = (i: number): Pos => ({
  x: stageW() / 2 + 1.1,
  z: (i - (state.dancerCount - 1) / 2) * 0.6,
})

function applyPositions() {
  needsRender = true
  const total = totalCounts()
  const c = clamp(playCount, 0, total)
  const { index, local } = blockAt(c)
  // 区間の頭 travelCounts カウントで、前のフォーメーションから移動してくる
  let from = state.formations[index]
  let to = state.formations[index]
  const fromIndex = index > 0 ? index - 1 : index
  let e = 1
  if (index > 0) {
    from = state.formations[index - 1]
    to = state.formations[index]
    const moveFrac = clamp(local / travelCounts, 0, 1)
    e = moveFrac * moveFrac * (3 - 2 * moveFrac) // 滑らかに（smoothstep）
  }
  dancerGroups.forEach((group, i) => {
    const fromBench = Boolean(state.bench[fromIndex]?.[i])
    const toBench = Boolean(state.bench[index]?.[i])
    group.visible = !toBench || (!fromBench && local < travelCounts)
    const a = fromBench ? wingPos(i) : (from[i] ?? { x: 0, z: 0 })
    const b = toBench ? wingPos(i) : (to[i] ?? a)
    group.position.set(a.x + (b.x - a.x) * e, 0, a.z + (b.z - a.z) * e)
  })
  const nextNowLabel =
    index === 0 || local >= travelCounts
      ? `フォーメーション${index + 1}`
      : `フォーメーション${index} → ${index + 1}`
  if (nextNowLabel !== lastNowLabel) {
    nowLabel.textContent = nextNowLabel
    lastNowLabel = nextNowLabel
  }
  const nextCountLabel = `${Math.floor(c) + 1}カウント目`
  if (nextCountLabel !== lastCountLabel) {
    countLabel.textContent = nextCountLabel
    lastCountLabel = nextCountLabel
  }
  let nextScrubValue: string
  if (hasAudio && audio.duration > 0) {
    nextScrubValue = String(Math.round((audio.currentTime / audio.duration) * 1000))
  } else {
    nextScrubValue = String(Math.round((c / Math.max(1, total)) * 1000))
  }
  if (nextScrubValue !== lastScrubValue || scrub.value !== nextScrubValue) {
    scrub.value = nextScrubValue
    lastScrubValue = nextScrubValue
  }
}

function animate(now: number) {
  const dt = Math.min(0.05, (now - lastTime) / 1000)
  lastTime = now
  if (exportingActive) return // 高速書き出し中は書き出し側で1コマずつ描くので、ここでは何もしない
  if (playing) {
    if (hasAudio) {
      // 曲がマスター時計：再生位置からカウントを決める
      playCount = timeToCount(audio.currentTime)
      applyPositions()
    } else {
      playCount += dt * (currentBpm() / 60) // 1秒で進むカウント数
      if (playCount >= totalCounts()) {
        if (loopCheck.checked && !recordingActive && totalCounts() > 0) {
          playCount = 0
        } else {
          playCount = totalCounts()
          playing = false
          playBtn.textContent = '▶ 再生'
        }
      }
      applyPositions()
    }
  }
  // 閲覧用2Dビューでは、再生位置に合ったフォーメーションを表示する
  if (viewerView === '2d' && !viewSection.hidden && playing) {
    const idx = blockAt(clamp(playCount, 0, totalCounts())).index
    if (idx !== state.current) {
      state.current = idx
      renderViewerTabs()
      drawViewer2D()
    }
  }
  controls?.update()
  if (recordingActive && !playing) stopRecording()
  if (renderer && scene && camera && (needsRender || playing || recordingActive)) {
    renderer.render(scene, camera)
    needsRender = false
  }
}

function resizeViewer() {
  if (!renderer || !camera) return
  const w = viewerEl.clientWidth
  const h = viewerEl.clientHeight
  if (w === 0 || h === 0) return
  renderer.setSize(w, h)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  needsRender = true
}

playBtn.addEventListener('click', () => {
  if (state.formations.length === 0) return
  if (hasAudio) {
    if (playing) {
      audio.pause()
      playing = false
      playBtn.textContent = '▶ 再生'
    } else {
      if (audio.ended || playCount >= totalCounts()) {
        audio.currentTime = 0
        playCount = 0
      }
      audio.loop = loopCheck.checked
      void audio.play()
      playing = true
      playBtn.textContent = '⏸ 一時停止'
    }
    return
  }
  if (!playing && playCount >= totalCounts()) playCount = 0
  playing = !playing
  playBtn.textContent = playing ? '⏸ 一時停止' : '▶ 再生'
})

$('stop-btn').addEventListener('click', () => {
  playing = false
  playBtn.textContent = '▶ 再生'
  if (hasAudio) {
    audio.pause()
    audio.currentTime = 0
  }
  playCount = 0
  applyPositions()
})

// ===== 動画の書き出し =====
// 基本は高速書き出し（下の tryFastExport）。対応していないブラウザでは、
// 再生しながら録る実時間録画（startRecording）に切り替える。
const recordBtn = $<HTMLButtonElement>('record-btn')
let recorder: MediaRecorder | null = null
let recordedChunks: Blob[] = []
let recordingActive = false
let recordingMime = ''

function startRecording() {
  if (!renderer) return
  const candidates = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm']
  recordingMime =
    candidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? ''
  if (!recordingMime) {
    recordBtn.textContent = 'このブラウザは動画の書き出しに未対応です'
    return
  }
  recordedChunks = []
  const stream = renderer.domElement.captureStream(30)
  recorder = new MediaRecorder(stream, { mimeType: recordingMime, videoBitsPerSecond: 8_000_000 })
  recorder.addEventListener('dataavailable', (ev) => {
    if (ev.data.size > 0) recordedChunks.push(ev.data)
  })
  recorder.addEventListener('stop', () => {
    const blob = new Blob(recordedChunks, { type: recordingMime.split(';')[0] })
    const ext = recordingMime.startsWith('video/mp4') ? 'mp4' : 'webm'
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `mark1-video.${ext}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    recorder = null
  })
  // 頭から再生して録る（録画中はループしない）
  playCount = 0
  if (hasAudio) {
    audio.loop = false
    audio.currentTime = 0
    void audio.play()
  }
  playing = true
  playBtn.textContent = '⏸ 一時停止'
  recordingActive = true
  recordBtn.textContent = '■ 録画を終わる'
  recorder.start(200)
}

function stopRecording() {
  if (!recordingActive) return
  recordingActive = false
  recordBtn.textContent = '● 動画で書き出す'
  if (playing) {
    playing = false
    playBtn.textContent = '▶ 再生'
    if (hasAudio) audio.pause()
  }
  recorder?.stop()
}

// ===== 高速書き出し（1コマずつ描いて動画にする。実時間で待たずに済む） =====
const EXPORT_FPS = 30
let exportCancelRequested = false

function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

// 使えるコーデックを探す（H.264を第一候補に、ダメならVP9）
async function findFastCodec(
  width: number,
  height: number,
): Promise<{ encoderCodec: string; muxerCodec: 'avc' | 'vp9' } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null
  const candidates: { encoderCodec: string; muxerCodec: 'avc' | 'vp9' }[] = [
    { encoderCodec: 'avc1.640028', muxerCodec: 'avc' },
    { encoderCodec: 'avc1.4d0028', muxerCodec: 'avc' },
    { encoderCodec: 'vp09.00.10.08', muxerCodec: 'vp9' },
  ]
  for (const c of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: c.encoderCodec,
        width,
        height,
        bitrate: 8_000_000,
        framerate: EXPORT_FPS,
      })
      if (support.supported) return c
    } catch {
      // この候補は使えないので次を試す
    }
  }
  return null
}

// 高速書き出しを試みる。対応していないブラウザなら false を返し、実時間録画に切り替える。
// 途中でやめた（キャンセル）場合も true を返す（ダウンロードはしない）。
async function tryFastExport(): Promise<boolean> {
  if (!renderer || !scene || !camera) return false
  const canvas = renderer.domElement
  const width = canvas.width - (canvas.width % 2) // H.264等は偶数サイズが必要
  const height = canvas.height - (canvas.height % 2)
  if (width < 2 || height < 2) return false
  const codec = await findFastCodec(width, height)
  if (!codec) return false

  const bpm = currentBpm()
  const totalSec = totalCounts() / (bpm / 60)
  const totalFrames = Math.max(1, Math.round(totalSec * EXPORT_FPS))
  const savedPlayCount = playCount

  // 再生中だったら止めておく（書き出し中は位置をこちらで動かすため）
  if (playing) {
    playing = false
    if (hasAudio) audio.pause()
  }
  playBtn.textContent = '▶ 再生'

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: codec.muxerCodec, width, height, frameRate: EXPORT_FPS },
    fastStart: 'in-memory',
  })
  let encoderError = false
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: () => {
      encoderError = true
    },
  })
  encoder.configure({
    codec: codec.encoderCodec,
    width,
    height,
    bitrate: 8_000_000,
    framerate: EXPORT_FPS,
  })

  exportingActive = true
  exportCancelRequested = false
  playBtn.disabled = true
  recordBtn.textContent = '書き出し中… 0%'

  let completed = false
  try {
    for (let i = 0; i < totalFrames; i++) {
      if (exportCancelRequested || encoderError) break
      playCount = (i / EXPORT_FPS) * (bpm / 60)
      applyPositions()
      renderer.render(scene, camera)
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1_000_000) / EXPORT_FPS),
        duration: Math.round(1_000_000 / EXPORT_FPS),
      })
      try {
        encoder.encode(frame, { keyFrame: i % 60 === 0 })
      } finally {
        frame.close()
      }
      // エンコードが溜まってきたら少し待つ
      while (encoder.encodeQueueSize > 5 && !exportCancelRequested && !encoderError) {
        await new Promise((r) => setTimeout(r, 5))
      }
      if (i % 10 === 0) {
        recordBtn.textContent = `書き出し中… ${Math.floor((i / totalFrames) * 100)}%`
        await new Promise((r) => setTimeout(r, 0)) // 画面の表示を更新させる
      }
    }
    if (!exportCancelRequested && !encoderError) {
      await encoder.flush()
      muxer.finalize()
      completed = true
    }
  } catch {
    encoderError = true
  } finally {
    try {
      encoder.close()
    } catch {
      // すでに閉じている場合は何もしない
    }
    exportingActive = false
    playBtn.disabled = false
    recordBtn.textContent = '● 動画で書き出す'
    // 書き出し前の再生位置に戻す（再生は止まった状態）
    playCount = savedPlayCount
    playing = false
    playBtn.textContent = '▶ 再生'
    applyPositions()
  }

  if (encoderError) return false // 失敗したら実時間録画に切り替える
  if (completed) downloadBlob(new Blob([target.buffer], { type: 'video/mp4' }), 'mark1-video.mp4')
  return true
}

recordBtn.addEventListener('click', () => {
  if (exportingActive) {
    exportCancelRequested = true // 高速書き出し中にもう一度押したらやめる
    return
  }
  if (recordingActive) {
    stopRecording()
    return
  }
  void (async () => {
    if (!(await tryFastExport())) startRecording()
  })()
})

scrub.addEventListener('input', () => {
  if (hasAudio && audio.duration > 0) {
    audio.currentTime = (Number(scrub.value) / 1000) * audio.duration
    playCount = timeToCount(audio.currentTime)
    applyPositions()
    return
  }
  playing = false
  playBtn.textContent = '▶ 再生'
  playCount = (Number(scrub.value) / 1000) * totalCounts()
  applyPositions()
})

function setCamera(kind: string) {
  if (!camera || !controls) return
  // 客席は段々になっているので、上から見下ろす角度にする（2026-12-04 本人の要望でさらに高くした）
  if (kind === 'front') camera.position.set(0, 6.5, 11.5)
  else if (kind === 'top') camera.position.set(0, 14, 0.01)
  else camera.position.set(7.5, 5.5, 8)
  controls.target.set(0, 0.8, 0)
  controls.update()
}

document.querySelectorAll<HTMLButtonElement>('.cam').forEach((b) => {
  b.addEventListener('click', () => setCamera(b.dataset.cam!))
})

// ===== モード切り替え =====
let viewerBuilt = false
function setMode(view: boolean) {
  setMenu(false)
  if (hasAudio && !audio.paused) audio.pause()
  playing = false
  playBtn.textContent = '▶ 再生'
  editSection.hidden = view
  viewSection.hidden = !view
  modeEditBtn.classList.toggle('active', !view)
  modeViewBtn.classList.toggle('active', view)
  if (view) {
    if (!viewerBuilt) {
      buildViewer()
      viewerBuilt = true
    } else {
      rebuildStage()
      rebuildDancers()
      resizeViewer()
    }
    playCount = 0
    playing = false
    playBtn.textContent = '▶ 再生'
    applyPositions()
    if (viewerView === '2d') {
      state.current = blockAt(clamp(playCount, 0, totalCounts())).index
      renderViewerTabs()
      drawViewer2D()
    }
  } else {
    drawEditor()
  }
}

modeEditBtn.addEventListener('click', () => setMode(false))
modeViewBtn.addEventListener('click', () => setMode(true))

window.addEventListener('resize', () => {
  if (!editSection.hidden) drawEditor()
  if (!viewSection.hidden) resizeViewer()
  if (!viewSection.hidden && viewerView === '2d') drawViewer2D()
})

// ===== 共有リンク（データをURLに埋め込んだ、見るだけのリンク） =====
const shareBtn = $<HTMLButtonElement>('share-btn')
const sharedBanner = $('shared-banner')
const sharedSaveBtn = $<HTMLButtonElement>('shared-save')
const sharedOpenBtn = $<HTMLButtonElement>('shared-open')

// バイト列 ⇄ base64url（URLにそのまま入れられる形）
function base64UrlEncode(bytes: Uint8Array): string {
  let bin = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

// ナンバーのデータをURLの断片（#s= の後ろ）にする。先頭の1文字が印：g=圧縮あり、r=圧縮なし
async function encodeSharePayload(data: ProjectData): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
      const packed = new Uint8Array(await new Response(stream).arrayBuffer())
      if (packed.length > 0) return 'g' + base64UrlEncode(packed)
    } catch {
      // 圧縮できなければ、そのままのデータでリンクを作る
    }
  }
  return 'r' + base64UrlEncode(bytes)
}

// URLの断片からナンバーのデータを復元する。読めなければ null
async function decodeSharePayload(payload: string): Promise<ProjectData | null> {
  try {
    const mark = payload.charAt(0)
    if (mark !== 'g' && mark !== 'r') return null
    let bytes = base64UrlDecode(payload.slice(1))
    if (mark === 'g') {
      if (typeof DecompressionStream === 'undefined') return null
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ProjectData
    return normalizeData(parsed)
  } catch {
    return null
  }
}

shareBtn.addEventListener('click', async () => {
  saveState()
  const payload = await encodeSharePayload(extractData(state))
  const url = `${location.href.split('#')[0]}#s=${payload}`
  try {
    await navigator.clipboard.writeText(url)
    const original = shareBtn.textContent
    shareBtn.textContent = 'コピーしました'
    setTimeout(() => {
      shareBtn.textContent = original
    }, 2000)
  } catch {
    // クリップボードが使えない環境では、リンクを見せて自分でコピーしてもらう
    window.prompt('このリンクをコピーして送ってください', url)
  }
})

// 共有モードに入る：データはメモリ上だけに置き、編集系の入口を隠して閲覧に固定する
// （2D／3Dの切り替えは閲覧モード共通のものを使う）
function enterSharedMode(data: ProjectData) {
  sharedMode = true
  state = { ...data, settings: state.settings, presets: state.presets }
  playCount = 0
  selectedDancer = -1
  const modeSwitch = document.querySelector('.mode-switch') as HTMLElement | null
  if (modeSwitch) modeSwitch.style.display = 'none'
  menuBtn.style.display = 'none'
  setMenu(false)
  settingsPanel.hidden = true
  sharedBanner.hidden = false
  renderTabs()
  setMode(true)
}

sharedSaveBtn.addEventListener('click', () => {
  // 共有されたナンバーを、自分のナンバーとして保存してから通常の画面で開き直す
  const p: Project = { id: newId(), name: '共有されたナンバー', data: extractData(state) }
  projects.push(p)
  activeId = p.id
  sharedMode = false
  saveState()
  history.replaceState(null, '', location.pathname + location.search)
  location.reload()
})

sharedOpenBtn.addEventListener('click', () => {
  // リンクの断片を消して、自分のMark1を通常どおり開き直す
  history.replaceState(null, '', location.pathname + location.search)
  location.reload()
})

// 起動時に #s= のリンクだったら共有モードに入る
async function initSharedMode() {
  if (!location.hash.startsWith('#s=')) return
  const data = await decodeSharePayload(location.hash.slice(3))
  if (data) enterSharedMode(data)
}

// ===== 初期化 =====
renderProjects()
renderTabs()
renderCustomPresets()
syncSettingsInputs()
drawEditor()
void initSharedMode()
