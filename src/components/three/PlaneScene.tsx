import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { Plane } from 'lucide-react'

/**
 * Model 3D pesawat (dibangun dari primitive Three.js, tanpa file model eksternal) dalam warna AVTEK: putih + oranye.
 * - mode 'loader': pesawat terbang berputar dengan jejak oranye (layar loading).
 * - mode 'hero'  : pesawat di landasan; phase 'taxi' saat login diproses, 'takeoff' setelah login berhasil.
 * Modul ini di-lazy-load agar Three.js tidak masuk bundle utama.
 */
export type PlanePhase = 'idle' | 'taxi' | 'takeoff'
interface Props { mode: 'loader' | 'hero'; phase?: PlanePhase; onTakeoffEnd?: () => void; className?: string }

const ORANGE = 0xe0662f
const TAKEOFF_MS = 1900

function buildPlane() {
  const g = new THREE.Group()
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.08 })
  const orange = new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.45, metalness: 0.05 })
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfd3e6, roughness: 0.15, metalness: 0.3 })

  // Badan pesawat: profil lathe sepanjang sumbu Y lalu diputar sehingga hidung menghadap +X.
  const prof = [[0.0, -1.95], [0.08, -1.9], [0.22, -1.45], [0.34, -0.8], [0.37, 0.2], [0.36, 0.9], [0.31, 1.35], [0.2, 1.68], [0.08, 1.85], [0.0, 1.9]]
    .map(([r, y]) => new THREE.Vector2(r, y))
  const fus = new THREE.LatheGeometry(prof, 40); fus.rotateZ(-Math.PI / 2)
  g.add(new THREE.Mesh(fus, white))

  // Garis oranye di sepanjang badan (motif company profile).
  for (const phi of [-0.18, Math.PI - 0.18]) {
    const stripe = new THREE.LatheGeometry(prof.slice(3, 7).map((v) => new THREE.Vector2(v.x + 0.004, v.y)), 12, phi, 0.36)
    stripe.rotateZ(-Math.PI / 2)
    g.add(new THREE.Mesh(stripe, orange))
  }

  // Kaca kokpit.
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.4), glass)
  cockpit.scale.set(1.5, 0.75, 1); cockpit.position.set(1.42, 0.14, 0); cockpit.rotation.z = -0.5
  g.add(cockpit)

  // Sayap utama (swept) diekstrusi dari shape 2D lalu direbahkan.
  const wingShape = (root: number, rootTail: number, tip: number, tipTail: number, span: number) => {
    const s = new THREE.Shape()
    s.moveTo(root, 0); s.lineTo(tip, span); s.lineTo(tipTail, span); s.lineTo(rootTail, 0); s.lineTo(tipTail, -span); s.lineTo(tip, -span); s.lineTo(root, 0)
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, 0.03, 0)
    return geo
  }
  const wing = new THREE.Mesh(wingShape(0.55, -0.45, -0.6, -0.95, 2.35), white); wing.position.y = -0.12
  g.add(wing)
  // Ujung sayap oranye (winglet).
  for (const z of [-2.35, 2.35]) {
    const wl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.04), orange); wl.position.set(-0.78, 0.04, z); wl.rotation.z = -0.35
    g.add(wl)
  }
  const stab = new THREE.Mesh(wingShape(-1.25, -1.6, -1.75, -1.95, 0.85), white); stab.position.y = 0.05
  g.add(stab)

  // Sirip tegak oranye.
  const fin = new THREE.Shape(); fin.moveTo(-1.0, 0.15); fin.lineTo(-1.7, 1.15); fin.lineTo(-1.98, 1.15); fin.lineTo(-1.9, 0.15); fin.lineTo(-1.0, 0.15)
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.05, bevelEnabled: false }); finGeo.translate(0, 0, -0.025)
  g.add(new THREE.Mesh(finGeo, orange))

  // Mesin di bawah sayap.
  for (const z of [-0.95, 0.95]) {
    const eng = new THREE.Group()
    const nac = new THREE.CylinderGeometry(0.17, 0.14, 0.62, 28, 1, true); nac.rotateZ(Math.PI / 2)
    eng.add(new THREE.Mesh(nac, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, side: THREE.DoubleSide })))
    const ring = new THREE.TorusGeometry(0.17, 0.035, 12, 32); ring.rotateY(Math.PI / 2); ring.translate(0.31, 0, 0)
    eng.add(new THREE.Mesh(ring, orange))
    const fan = new THREE.CircleGeometry(0.15, 24); fan.rotateY(Math.PI / 2); fan.translate(0.26, 0, 0)
    eng.add(new THREE.Mesh(fan, new THREE.MeshStandardMaterial({ color: 0xd9dee5, roughness: 0.6 })))
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.04), white); pylon.position.set(-0.02, 0.12, 0)
    eng.add(pylon)
    eng.position.set(0.12, -0.36, z)
    g.add(eng)
  }
  return g
}

/** Bayangan lembut (tekstur radial) di bawah pesawat. */
function shadowBlob() {
  const c = document.createElement('canvas'); c.width = c.height = 128
  const ctx = c.getContext('2d')!
  const gr = ctx.createRadialGradient(64, 64, 4, 64, 64, 62)
  gr.addColorStop(0, 'rgba(200,83,31,0.35)'); gr.addColorStop(1, 'rgba(200,83,31,0)')
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 128, 128)
  const m = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 2.2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }))
  m.rotation.x = -Math.PI / 2
  return m
}

export default function PlaneScene({ mode, phase = 'idle', onTakeoffEnd, className }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const phaseRef = useRef<PlanePhase>(phase)
  const endRef = useRef(onTakeoffEnd)
  const [failed, setFailed] = useState(false)
  phaseRef.current = phase
  endRef.current = onTakeoffEnd

  // Fallback tanpa WebGL / reduced motion: animasi takeoff dilewati agar login tidak tertahan.
  useEffect(() => {
    if (phase !== 'takeoff') return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (failed || reduce) { const t = setTimeout(() => endRef.current?.(), 0); return () => clearTimeout(t) }
  }, [phase, failed])

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
    } catch { setFailed(true); return }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    el.appendChild(renderer.domElement)
    renderer.domElement.style.display = 'block'

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(mode === 'loader' ? 38 : 34, 1, 0.1, 100)
    scene.add(new THREE.HemisphereLight(0xffffff, 0xfbe2d4, 1.5))
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(3, 6, 5); scene.add(sun)
    const rim = new THREE.DirectionalLight(0xffd2bb, 0.9); rim.position.set(-5, 2, -4); scene.add(rim)

    const plane = buildPlane()
    const yaw = new THREE.Group(); const roll = new THREE.Group()
    roll.add(plane); yaw.add(roll); scene.add(yaw)

    const disposables: { dispose: () => void }[] = []
    let shadow: THREE.Mesh | null = null
    const dashes: THREE.Mesh[] = []
    const trail: THREE.Mesh[] = []
    const history: THREE.Vector3[] = []

    if (mode === 'hero') {
      camera.position.set(3.6, 2.6, 8.6); camera.lookAt(0.5, 1.15, 0)
      shadow = shadowBlob(); shadow.position.y = -1.05; scene.add(shadow)
      // Garis tengah landasan oranye; bergerak berlawanan arah pesawat untuk memberi kesan melaju.
      const dashGeo = new THREE.PlaneGeometry(0.9, 0.08); dashGeo.rotateX(-Math.PI / 2); disposables.push(dashGeo)
      const dashMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.55 }); disposables.push(dashMat)
      for (let i = 0; i < 14; i++) { const d = new THREE.Mesh(dashGeo, dashMat); d.position.set(-9 + i * 1.6, -1.06, 0); scene.add(d); dashes.push(d) }
      const edgeGeo = new THREE.PlaneGeometry(26, 0.03); edgeGeo.rotateX(-Math.PI / 2); disposables.push(edgeGeo)
      const edgeMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.25 }); disposables.push(edgeMat)
      for (const z of [-1.6, 1.6]) { const e = new THREE.Mesh(edgeGeo, edgeMat); e.position.set(0, -1.06, z); scene.add(e) }
      yaw.rotation.y = -0.32
    } else {
      camera.position.set(0, 2.6, 7.2); camera.lookAt(0, 0, 0)
      plane.scale.setScalar(0.62)
      const tGeo = new THREE.SphereGeometry(0.09, 12, 10); disposables.push(tGeo)
      for (let i = 0; i < 28; i++) {
        const m = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.75 * (1 - i / 28) }); disposables.push(m)
        const s = new THREE.Mesh(tGeo, m); s.scale.setScalar(1 - i / 34); scene.add(s); trail.push(s)
      }
    }

    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1
      renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      // Panel tinggi (desktop): pesawat di separuh bawah agar judul terbaca. Banner lebar (HP/tablet): pesawat di tengah.
      if (mode === 'hero') camera.lookAt(0.5, w / h > 1.2 ? 0.1 : 1.15, 0)
      // Layar sempit: mundurkan kamera agar sayap tidak terpotong.
      camera.zoom = Math.min(1, (w / h) / 1.15) * (mode === 'hero' ? 1 : 1.1) || 1
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize); ro.observe(el)

    const clock = new THREE.Clock()
    let raf = 0, speed = 0.8, takeoffAt = 0, ended = false
    const tick = () => {
      const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime
      const ph = phaseRef.current
      if (mode === 'hero') {
        let p = 0
        if (ph === 'takeoff') {
          if (!takeoffAt) takeoffAt = performance.now()
          p = Math.min(1, (performance.now() - takeoffAt) / TAKEOFF_MS)
          if (p >= 1 && !ended) { ended = true; endRef.current?.() }
        } else { takeoffAt = 0; ended = false }
        const target = ph === 'takeoff' ? 4 + p * 22 : ph === 'taxi' ? 4 : 0.8
        speed += (target - speed) * Math.min(1, dt * 3)
        for (const d of dashes) { d.position.x -= speed * dt; if (d.position.x < -11) d.position.x += 14 * 1.6 }
        const e = p * p
        const lift = Math.max(0, p - 0.18)
        yaw.position.set(e * 10, Math.pow(lift, 1.6) * 7, -e * 2.5)
        roll.rotation.z = Math.min(1, lift / 0.25) * 0.3                                    // nose up
        plane.position.y = ph === 'takeoff' ? 0 : Math.sin(t * 1.6) * 0.05 + (ph === 'taxi' ? Math.sin(t * 40) * 0.008 : 0)
        roll.rotation.x = ph === 'idle' ? Math.sin(t * 0.9) * 0.03 : 0
        if (shadow) {
          shadow.position.x = yaw.position.x
          ;(shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - lift * 2.5)
        }
      } else {
        const a = t * 1.15
        const pos = new THREE.Vector3(Math.cos(a) * 2.1, Math.sin(a * 2) * 0.22, Math.sin(a) * 1.15)
        yaw.position.copy(pos)
        yaw.rotation.y = Math.atan2(-Math.cos(a) * 1.15, -Math.sin(a) * 2.1)                // menghadap arah gerak
        roll.rotation.x = -0.5                                                               // miring ke dalam lingkaran
        roll.rotation.z = Math.cos(a * 2) * 0.12
        history.unshift(pos.clone()); if (history.length > trail.length * 2) history.length = trail.length * 2
        trail.forEach((s, i) => { const h = history[i * 2]; if (h) { s.position.copy(h); s.visible = true } else s.visible = false })
      }
      renderer.render(scene, camera)
      if (!reduce) raf = requestAnimationFrame(tick)
    }
    tick()

    return () => {
      cancelAnimationFrame(raf); ro.disconnect()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.geometry) m.geometry.dispose()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else if (mat) { (mat as THREE.MeshBasicMaterial).map?.dispose(); mat.dispose() }
      })
      disposables.forEach((d) => d.dispose())
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    }
  }, [mode])

  if (failed) return <div className={`grid place-items-center text-brand-500 ${className ?? ''}`}><Plane size={mode === 'loader' ? 48 : 96} strokeWidth={1.4} /></div>
  return <div ref={host} className={className} aria-hidden="true" />
}
