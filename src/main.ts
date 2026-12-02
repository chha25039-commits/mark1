import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

// ===== 舞台の寸法（メートル） =====
const STAGE_W = 12 // 横：x は -6 〜 +6（バミの数字そのまま）
const STAGE_D = 6 // 奥行き：z は -3（舞台奥）〜 +3（客席側）

const COLORS = [
  '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594',
  '#0090ff', '#8e4ec6', '#e93d82', '#6e7180', '#a3521f',
  '#3e9b4f', '#7cc7ff', '#b5e048', '#ff8fb2', '#8d6e63', '#5c7cfa',
]

type Pos = { x: number; z: number }
type State = {
  dancerCount: number
  formations: Pos[][]
  current: number
}

const STORAGE_KEY = 'bamiri3d-v1'

function linePositions(n: number): Pos[] {
  const out: Pos[] = []
  const spacing = n > 1 ? Math.min(1.6, 10 / (n - 1)) : 0
  for (let i = 0; i < n; i++) out.push({ x: (i - (n - 1) / 2) * spacing, z: 0 })
  return out
}

function veePositions(n: number): Pos[] {
  const base = linePositions(n)
  return base.map((p) => ({ x: p.x, z: 0.9 - Math.abs(p.x) * 0.32 }))
}

function defaultState(): State {
  return {
    dancerCount: 6,
    formations: [linePositions(6), veePositions(6)],
    current: 0,
  }
}

function loadState(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaultState()
    const parsed = JSON.parse(raw) as State
    if (!parsed.formations?.length || !parsed.dancerCount) return defaultState()
    return parsed
  } catch {
    return defaultState()
  }
}

let state = loadState()

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // 保存できなくても動作は続ける
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const snap = (v: number) => Math.round(v / 0.25) * 0.25

// ===== DOM =====
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const editSection = $('edit-section')
const viewSection = $('view-section')
const modeEditBtn = $<HTMLButtonElement>('mode-edit')
const modeViewBtn = $<HTMLButtonElement>('mode-view')
const tabsEl = $('formation-tabs')
const dancerCountEl = $('dancer-count')
const editorCanvas = $<HTMLCanvasElement>('editor')
const ectx = editorCanvas.getContext('2d')!

// ===== 配置モード（2Dエディタ） =====
let cssW = 0
let cssH = 0
const ppm = () => cssW / STAGE_W // 1メートルあたりのpx

function toPx(p: Pos) {
  return { px: (p.x + STAGE_W / 2) * ppm(), py: (p.z + STAGE_D / 2) * ppm() }
}
function toStage(px: number, py: number): Pos {
  return { x: px / ppm() - STAGE_W / 2, z: py / ppm() - STAGE_D / 2 }
}

function drawEditor() {
  const dpr = window.devicePixelRatio || 1
  const w = editorCanvas.clientWidth
  if (w === 0) return
  cssW = w
  cssH = (w * STAGE_D) / STAGE_W
  editorCanvas.width = Math.round(w * dpr)
  editorCanvas.height = Math.round(cssH * dpr)
  editorCanvas.style.height = `${cssH}px`
  ectx.setTransform(dpr, 0, 0, dpr, 0, 0)

  // 舞台
  ectx.fillStyle = '#20242e'
  ectx.fillRect(0, 0, cssW, cssH)

  // グリッド（1mごと）
  ectx.strokeStyle = 'rgba(255,255,255,0.13)'
  ectx.lineWidth = 1
  for (let x = -6; x <= 6; x++) {
    const { px } = toPx({ x, z: 0 })
    ectx.beginPath()
    ectx.moveTo(px, 0)
    ectx.lineTo(px, cssH)
    ectx.stroke()
  }
  for (let z = -3; z <= 3; z++) {
    const { py } = toPx({ x: 0, z })
    ectx.beginPath()
    ectx.moveTo(0, py)
    ectx.lineTo(cssW, py)
    ectx.stroke()
  }
  // センターライン
  const c = toPx({ x: 0, z: 0 })
  ectx.strokeStyle = 'rgba(255,197,61,0.55)'
  ectx.lineWidth = 2
  ectx.beginPath()
  ectx.moveTo(c.px, 0)
  ectx.lineTo(c.px, cssH)
  ectx.stroke()
  // 客席側の縁
  ectx.strokeStyle = 'rgba(255,255,255,0.5)'
  ectx.lineWidth = 3
  ectx.beginPath()
  ectx.moveTo(0, cssH - 1)
  ectx.lineTo(cssW, cssH - 1)
  ectx.stroke()

  // バミの数字（客席側の縁）
  ectx.fillStyle = 'rgba(255,255,255,0.65)'
  ectx.font = '11px sans-serif'
  ectx.textAlign = 'center'
  for (let x = -6; x <= 6; x++) {
    const { px } = toPx({ x, z: 0 })
    ectx.fillText(String(x), px, cssH - 6)
  }
  ectx.textAlign = 'left'
  ectx.fillText('奥', 6, 14)
  ectx.textAlign = 'right'
  ectx.fillText('客席側', cssW - 6, cssH - 18)

  // ダンサー
  const formation = state.formations[state.current]
  formation.forEach((p, i) => {
    const { px, py } = toPx(p)
    ectx.beginPath()
    ectx.arc(px, py, 15, 0, Math.PI * 2)
    ectx.fillStyle = COLORS[i % COLORS.length]
    ectx.fill()
    ectx.lineWidth = 2
    ectx.strokeStyle = i === selectedDancer ? '#fff' : 'rgba(0,0,0,0.35)'
    ectx.stroke()
    ectx.fillStyle = '#fff'
    ectx.font = 'bold 13px sans-serif'
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillText(String(i + 1), px, py)
    ectx.textBaseline = 'alphabetic'
  })
}

let selectedDancer = -1
let dragging = -1

function editorPos(e: PointerEvent): { px: number; py: number } {
  const rect = editorCanvas.getBoundingClientRect()
  return { px: e.clientX - rect.left, py: e.clientY - rect.top }
}

editorCanvas.addEventListener('pointerdown', (e) => {
  const { px, py } = editorPos(e)
  const formation = state.formations[state.current]
  dragging = -1
  for (let i = formation.length - 1; i >= 0; i--) {
    const p = toPx(formation[i])
    if (Math.hypot(p.px - px, p.py - py) <= 17) {
      dragging = i
      break
    }
  }
  selectedDancer = dragging
  if (dragging >= 0) {
    editorCanvas.setPointerCapture(e.pointerId)
    editorCanvas.style.cursor = 'grabbing'
  }
  drawEditor()
})

editorCanvas.addEventListener('pointermove', (e) => {
  if (dragging < 0) return
  const { px, py } = editorPos(e)
  const s = toStage(px, py)
  state.formations[state.current][dragging] = {
    x: clamp(snap(s.x), -5.7, 5.7),
    z: clamp(snap(s.z), -2.7, 2.7),
  }
  drawEditor()
})

const endDrag = () => {
  if (dragging >= 0) saveState()
  dragging = -1
  editorCanvas.style.cursor = 'grab'
}
editorCanvas.addEventListener('pointerup', endDrag)
editorCanvas.addEventListener('pointercancel', endDrag)

// ===== フォーメーション／人数の操作 =====
function renderTabs() {
  tabsEl.innerHTML = ''
  state.formations.forEach((_, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = String(i + 1)
    if (i === state.current) b.classList.add('active')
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
}

$('formation-add').addEventListener('click', () => {
  const last = state.formations[state.formations.length - 1]
  state.formations.push(last.map((p) => ({ ...p })))
  state.current = state.formations.length - 1
  saveState()
  renderTabs()
  drawEditor()
})

$('formation-remove').addEventListener('click', () => {
  if (state.formations.length <= 1) return
  state.formations.splice(state.current, 1)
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
  saveState()
  renderTabs()
  drawEditor()
})

$('dancer-remove').addEventListener('click', () => {
  if (state.dancerCount <= 1) return
  state.dancerCount--
  state.formations.forEach((f) => f.pop())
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
  saveState()
  drawEditor()
}

document.querySelectorAll<HTMLButtonElement>('.preset').forEach((b) => {
  b.addEventListener('click', () => applyPreset(b.dataset.preset!))
})

// ===== 閲覧モード（3D） =====
const viewerEl = $('viewer')
const playBtn = $<HTMLButtonElement>('play-btn')
const loopCheck = $<HTMLInputElement>('loop-check')
const bpmInput = $<HTMLInputElement>('bpm-input')
const travelInput = $<HTMLInputElement>('travel-input')
const travelLabel = $('travel-label')
let travelRatio = 0.5 // 8カウントのうち移動に使う割合（残りは到着して止まる）

travelInput.addEventListener('input', () => {
  travelRatio = Number(travelInput.value) / 100
  travelLabel.textContent =
    travelRatio >= 1 ? '8カウント全部で移動' : `前半${travelInput.value}%で移動`
  applyPositions()
})
const scrub = $<HTMLInputElement>('scrub')
const nowLabel = $('now-label')

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let dancerGroups: THREE.Group[] = []
let playT = 0 // 0 〜 (フォーメーション数-1)。小数部が移動の進み具合
let playing = false
let lastTime = 0

function makeFloorTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas')
  cv.width = 1024
  cv.height = 512
  const g = cv.getContext('2d')!
  g.fillStyle = '#23262f'
  g.fillRect(0, 0, 1024, 512)
  const sx = 1024 / STAGE_W
  const sz = 512 / STAGE_D
  g.strokeStyle = 'rgba(255,255,255,0.14)'
  g.lineWidth = 1
  for (let x = -6; x <= 6; x++) {
    g.beginPath()
    g.moveTo((x + 6) * sx, 0)
    g.lineTo((x + 6) * sx, 512)
    g.stroke()
  }
  for (let z = -3; z <= 3; z++) {
    g.beginPath()
    g.moveTo(0, (z + 3) * sz)
    g.lineTo(1024, (z + 3) * sz)
    g.stroke()
  }
  g.strokeStyle = 'rgba(255,197,61,0.6)'
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(512, 0)
  g.lineTo(512, 512)
  g.stroke()
  g.fillStyle = 'rgba(255,255,255,0.7)'
  g.font = '22px sans-serif'
  g.textAlign = 'center'
  for (let x = -6; x <= 6; x++) g.fillText(String(x), (x + 6) * sx, 500)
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
  renderer.setPixelRatio(window.devicePixelRatio || 1)
  viewerEl.appendChild(renderer.domElement)

  scene = new THREE.Scene()
  scene.background = new THREE.Color('#14161c')

  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200)
  camera.position.set(0, 2.2, 10.5)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 0.8, 0)
  controls.maxPolarAngle = Math.PI * 0.55
  controls.minDistance = 3
  controls.maxDistance = 30

  scene.add(new THREE.HemisphereLight(0xffffff, 0x334, 0.9))
  const dir = new THREE.DirectionalLight(0xffffff, 1.6)
  dir.position.set(4, 9, 6)
  scene.add(dir)

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(STAGE_W, STAGE_D),
    new THREE.MeshStandardMaterial({ map: makeFloorTexture(), roughness: 0.95 }),
  )
  floor.rotation.x = -Math.PI / 2
  scene.add(floor)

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

function rebuildDancers() {
  if (!scene) return
  dancerGroups.forEach((gr) => scene!.remove(gr))
  dancerGroups = []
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
    group.add(num)
    scene.add(group)
    dancerGroups.push(group)
  }
  applyPositions()
}

function segments() {
  return Math.max(0, state.formations.length - 1)
}

function applyPositions() {
  const segs = segments()
  const t = clamp(playT, 0, segs)
  const seg = Math.min(Math.floor(t), Math.max(0, segs - 1))
  const frac = segs === 0 ? 0 : t - seg
  const moveFrac = clamp(frac / travelRatio, 0, 1) // 移動は区間の前半で終える
  const e = moveFrac * moveFrac * (3 - 2 * moveFrac) // 滑らかに（smoothstep）
  const from = state.formations[seg]
  const to = state.formations[Math.min(seg + 1, state.formations.length - 1)]
  dancerGroups.forEach((group, i) => {
    const a = from[i] ?? { x: 0, z: 0 }
    const b = to[i] ?? a
    group.position.set(a.x + (b.x - a.x) * e, 0, a.z + (b.z - a.z) * e)
  })
  if (segs === 0 || frac === 0) {
    nowLabel.textContent = `フォーメーション${seg + 1}`
  } else if (moveFrac >= 1) {
    nowLabel.textContent = `フォーメーション${seg + 2}`
  } else {
    nowLabel.textContent = `フォーメーション${seg + 1} → ${seg + 2}`
  }
  const total = Math.max(1, segs)
  scrub.value = String(Math.round((t / total) * 1000))
}

function animate(now: number) {
  const dt = Math.min(0.05, (now - lastTime) / 1000)
  lastTime = now
  if (playing) {
    const bpm = clamp(Number(bpmInput.value) || 120, 40, 240)
    const segDuration = 8 * (60 / bpm) // 8カウントぶんの秒数
    playT += dt / segDuration
    if (playT >= segments()) {
      if (loopCheck.checked && segments() > 0) {
        playT = 0
      } else {
        playT = segments()
        playing = false
        playBtn.textContent = '▶ 再生'
      }
    }
    applyPositions()
  }
  controls?.update()
  if (renderer && scene && camera) renderer.render(scene, camera)
}

function resizeViewer() {
  if (!renderer || !camera) return
  const w = viewerEl.clientWidth
  const h = viewerEl.clientHeight
  if (w === 0 || h === 0) return
  renderer.setSize(w, h)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}

playBtn.addEventListener('click', () => {
  if (segments() === 0) return
  if (!playing && playT >= segments()) playT = 0
  playing = !playing
  playBtn.textContent = playing ? '⏸ 一時停止' : '▶ 再生'
})

$('stop-btn').addEventListener('click', () => {
  playing = false
  playBtn.textContent = '▶ 再生'
  playT = 0
  applyPositions()
})

scrub.addEventListener('input', () => {
  playing = false
  playBtn.textContent = '▶ 再生'
  playT = (Number(scrub.value) / 1000) * Math.max(1, segments())
  applyPositions()
})

function setCamera(kind: string) {
  if (!camera || !controls) return
  if (kind === 'front') camera.position.set(0, 1.8, 10.5)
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
  editSection.hidden = view
  viewSection.hidden = !view
  modeEditBtn.classList.toggle('active', !view)
  modeViewBtn.classList.toggle('active', view)
  if (view) {
    if (!viewerBuilt) {
      buildViewer()
      viewerBuilt = true
    } else {
      rebuildDancers()
      resizeViewer()
    }
    playT = 0
    playing = false
    playBtn.textContent = '▶ 再生'
    applyPositions()
  } else {
    drawEditor()
  }
}

modeEditBtn.addEventListener('click', () => setMode(false))
modeViewBtn.addEventListener('click', () => setMode(true))

window.addEventListener('resize', () => {
  if (!editSection.hidden) drawEditor()
  if (!viewSection.hidden) resizeViewer()
})

// ===== 初期化 =====
renderTabs()
drawEditor()
