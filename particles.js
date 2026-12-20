const glyphs = ' .,:;+=*#%@';
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const mix = (a, b, t) => a + (b - a) * t;
const palettes = {
  smoke: { face: [170, 215, 225], hot: [210, 240, 250], cold: [45, 83, 105] },
  fire: { face: [255, 175, 82], hot: [255, 238, 145], cold: [150, 36, 20] },
  dust: { face: [65, 240, 157], hot: [190, 255, 215], cold: [18, 100, 75] }
};

export class ParticleFace {
  constructor(connections) {
    this.triangles = [];
    for (let i = 0; i + 2 < connections.length; i += 3) {
      const ids = [...new Set(connections.slice(i, i + 3).flatMap(e => [e.start, e.end]))];
      if (ids.length === 3) this.triangles.push(ids);
    }
    this.surface = document.createElement('canvas');
    this.surfaceContext = this.surface.getContext('2d', { willReadFrequently: true });
    this.points = [];
    this.particles = [];
    this.mode = 'smoke';
    this.energy = 0;
    this.jaw = 0;
    this.smile = 0;
    this.credit = 0;
    this.lastDetection = 0;
  }

  update(landmarks, blendshapes, now) {
    if (!landmarks) {
      this.points = [];
      this.lastDetection = 0;
      return;
    }
    const dt = this.lastDetection ? clamp((now - this.lastDetection) / 1000, 0.012, 0.2) : 0.033;
    this.lastDetection = now;
    const alpha = 1 - Math.exp(-dt * 19);
    const old = this.points;
    this.points = landmarks.map((p, i) => {
      const target = { x: 1 - p.x, y: p.y, z: p.z };
      const prev = old[i];
      if (!prev) return { ...target, vx: 0, vy: 0, vz: 0 };
      const x = mix(prev.x, target.x, alpha);
      const y = mix(prev.y, target.y, alpha);
      const z = mix(prev.z, target.z, alpha);
      return { x, y, z, vx: mix(prev.vx, (x - prev.x) / dt, alpha), vy: mix(prev.vy, (y - prev.y) / dt, alpha), vz: mix(prev.vz, (z - prev.z) / dt, alpha) };
    });
    const scores = Object.fromEntries((blendshapes?.categories || []).map(c => [c.categoryName, c.score]));
    this.jaw = mix(this.jaw, scores.jawOpen || 0, alpha);
    this.smile = mix(this.smile, ((scores.mouthSmileLeft || 0) + (scores.mouthSmileRight || 0)) / 2, alpha);
    const nose = this.points[1];
    this.energy = mix(this.energy, clamp(Math.hypot(nose.vx, nose.vy, nose.vz) * 3 + this.jaw * 0.85 + this.smile * 0.3, 0, 1), alpha);
  }

  clear() {
    this.particles = [];
    this.credit = 0;
  }

  project(p, view) {
    const depth = clamp(1 - p.z * 0.85, 0.7, 1.5);
    return { x: view.x + view.w * (0.5 + (p.x - 0.5) * depth), y: view.y + view.h * (0.5 + (p.y - 0.5) * depth) };
  }

  drawSurface(ctx, view, cell, palette, strength) {
    const cols = Math.ceil(view.w / cell), rows = Math.ceil(view.h / cell);
    const surface = this.surface, sc = this.surfaceContext;
    if (surface.width !== cols || surface.height !== rows) {
      surface.width = cols;
      surface.height = rows;
    }
    sc.clearRect(0, 0, cols, rows);
    const points = this.points;
    const projected = points.map(p => this.project(p, { x: 0, y: 0, w: cols, h: rows }));
    const faces = this.triangles.filter(ids => ids.every(id => points[id])).map(ids => {
      const [a, b, c] = ids.map(id => points[id]);
      const u = [b.x - a.x, (b.y - a.y) * view.h / view.w, b.z - a.z];
      const v = [c.x - a.x, (c.y - a.y) * view.h / view.w, c.z - a.z];
      const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
      const sign = nz > 0 ? -1 : 1;
      const length = Math.hypot(nx, ny, nz) || 1;
      const light = clamp(sign * (-0.45 * nx - 0.45 * ny - 0.77 * nz) / length, 0, 1);
      return { ids, z: (a.z + b.z + c.z) / 3, shade: Math.round(64 + 190 * light) };
    }).sort((a, b) => b.z - a.z);
    for (const face of faces) {
      const [a, b, c] = face.ids.map(id => projected[id]);
      sc.fillStyle = `rgb(${face.shade},${face.shade},${face.shade})`;
      sc.strokeStyle = sc.fillStyle;
      sc.lineWidth = 0.3;
      sc.beginPath(); sc.moveTo(a.x, a.y); sc.lineTo(b.x, b.y); sc.lineTo(c.x, c.y); sc.closePath(); sc.fill(); sc.stroke();
    }
    const pixels = sc.getImageData(0, 0, cols, rows).data;
    ctx.fillStyle = `rgb(${palette.face.join(',')})`;
    ctx.font = `${cell}px monospace`;
    ctx.textBaseline = 'top';
    ctx.globalAlpha = 0.8 - strength * this.energy * 0.3;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        if (pixels[i + 3] < 100) continue;
        const shade = pixels[i] / 255;
        const char = glyphs[Math.max(1, Math.floor(shade * (glyphs.length - 1)))];
        ctx.fillText(char, view.x + x * cell, view.y + y * cell);
      }
    }
  }

  emit(dt, strength) {
    if (!this.points.length) return;
    const limit = innerWidth < 600 ? 900 : 2200;
    this.credit += dt * (160 + 900 * this.energy) * strength;
    const count = Math.min(Math.floor(this.credit), limit - this.particles.length);
    this.credit -= Math.floor(this.credit);
    const center = this.points[1];
    for (let i = 0; i < count; i++) {
      const p = this.points[Math.floor(Math.random() * Math.min(this.points.length, 468))];
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.02 + this.energy * 0.10;
      const life = 0.8 + Math.random() * 1.7;
      this.particles.push({ x: p.x, y: p.y, z: p.z, vx: p.vx * 0.4 + (p.x - center.x) * 0.25 + Math.cos(angle) * speed, vy: p.vy * 0.4 + (p.y - center.y) * 0.25 + Math.sin(angle) * speed, vz: p.vz * 0.3 - Math.random() * 0.07, age: 0, life, seed: Math.random() * 100, glyph: glyphs[1 + Math.floor(Math.random() * (glyphs.length - 1))] });
    }
  }

  draw(ctx, width, height, video, dt, now, strength) {
    const aspect = video.videoWidth / video.videoHeight || 4 / 3;
    const w = Math.min(width, height * aspect), h = w / aspect;
    const view = { x: (width - w) / 2, y: (height - h) / 2, w, h };
    const cell = width < 600 ? 7 : 8;
    const palette = palettes[this.mode];
    ctx.fillStyle = '#030507'; ctx.fillRect(0, 0, width, height);
    ctx.save();
    if (this.points.length) this.drawSurface(ctx, view, cell, palette, strength);
    this.emit(dt, strength);
    const ascent = this.mode === 'dust' ? 0.012 : this.mode === 'fire' ? 0.24 : 0.09;
    const time = now / 1000;
    ctx.textBaseline = 'top';
    const alive = [];
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const turbulence = Math.sin(p.y * 19 + p.seed + time * 2) * 0.045;
      p.vx += (turbulence - p.vx * 0.6) * dt;
      p.vy += (-ascent - p.vy * 0.5 + Math.cos(p.x * 13 + time + p.seed) * 0.025) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const t = p.age / p.life;
      const projected = this.project(p, view);
      const size = Math.round(cell * (0.75 + t * 0.65));
      const color = palette.hot.map((value, i) => Math.round(mix(value, palette.cold[i], t)));
      ctx.fillStyle = `rgb(${color.join(',')})`;
      ctx.globalAlpha = (1 - t) ** 1.5 * Math.min(1, p.age * 14);
      ctx.font = `${size}px monospace`;
      ctx.fillText(p.glyph, projected.x, projected.y);
      alive.push(p);
    }
    this.particles = alive;
    ctx.restore();
  }
}
