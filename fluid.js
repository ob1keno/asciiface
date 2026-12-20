// Semi-Lagrangian incompressible fluid on a CPU grid. All distances are in grid cells.
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const ramp = ' .,:;irsXA253hMHGS#9B&@';
const colors = {
  smoke: [[20, 30, 40], [87, 124, 153], [196, 218, 229], [255, 248, 223]],
  fire: [[63, 18, 16], [211, 45, 12], [255, 144, 39], [255, 246, 184]],
  dust: [[12, 38, 29], [33, 142, 92], [118, 236, 160], [224, 255, 222]]
};

export class FluidGrid {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.size = width * height;
    for (const field of ['density', 'heat', 'u', 'v', 'nextU', 'nextV', 'nextDensity', 'nextHeat', 'pressure', 'nextPressure', 'divergence', 'curl']) {
      this[field] = new Float32Array(this.size);
    }
  }

  splat(x, y, radius, amount, heat, vx, vy) {
    const w = this.width, h = this.height;
    const x0 = Math.max(1, Math.floor(x - radius)), x1 = Math.min(w - 2, Math.ceil(x + radius));
    const y0 = Math.max(1, Math.floor(y - radius)), y1 = Math.min(h - 2, Math.ceil(y + radius));
    const inverseRadius = 1 / (radius * radius);
    for (let iy = y0; iy <= y1; iy++) {
      for (let ix = x0; ix <= x1; ix++) {
        const distance = ((ix - x) ** 2 + (iy - y) ** 2) * inverseRadius;
        if (distance >= 1) continue;
        const weight = (1 - distance) ** 2;
        const i = iy * w + ix;
        this.density[i] = Math.min(5, this.density[i] + amount * weight);
        this.heat[i] = Math.min(4, this.heat[i] + heat * weight);
        this.u[i] += vx * weight;
        this.v[i] += vy * weight;
      }
    }
  }

  sample(field, x, y) {
    const w = this.width;
    x = clamp(x, 0.5, w - 1.5);
    y = clamp(y, 0.5, this.height - 1.5);
    const ix = x | 0, iy = y | 0;
    const fx = x - ix, fy = y - iy, i = iy * w + ix;
    return (field[i] * (1 - fx) + field[i + 1] * fx) * (1 - fy) + (field[i + w] * (1 - fx) + field[i + w + 1] * fx) * fy;
  }

  advect(output, input, dt, decay) {
    const w = this.width, h = this.height;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        output[i] = this.sample(input, x - this.u[i] * dt, y - this.v[i] * dt) * decay;
      }
    }
  }

  project(iterations) {
    const w = this.width, h = this.height;
    let pressure = this.pressure, next = this.nextPressure;
    pressure.fill(0);
    next.fill(0);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        this.divergence[i] = -0.5 * (this.u[i + 1] - this.u[i - 1] + this.v[i + w] - this.v[i - w]);
      }
    }
    for (let k = 0; k < iterations; k++) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          next[i] = (this.divergence[i] + pressure[i - 1] + pressure[i + 1] + pressure[i - w] + pressure[i + w]) * 0.25;
        }
      }
      [pressure, next] = [next, pressure];
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        this.u[i] -= 0.5 * (pressure[i + 1] - pressure[i - 1]);
        this.v[i] -= 0.5 * (pressure[i + w] - pressure[i - w]);
      }
    }
  }

  step(dt, mode, time, iterations = 12) {
    const w = this.width, h = this.height;
    const buoyancy = mode === 'fire' ? 28 : mode === 'dust' ? 5 : 14;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        this.curl[i] = 0.5 * (this.v[i + 1] - this.v[i - 1] - this.u[i + w] + this.u[i - w]);
      }
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = Math.abs(this.curl[i + 1]) - Math.abs(this.curl[i - 1]);
        const gy = Math.abs(this.curl[i + w]) - Math.abs(this.curl[i - w]);
        const length = Math.hypot(gx, gy) + 0.001;
        const swirl = 10 * this.curl[i] * dt / length;
        const density = this.density[i];
        this.u[i] = clamp(this.u[i] + gy * swirl + Math.sin(y * 0.13 + time * 1.4) * density * dt * 3, -75, 75);
        this.v[i] = clamp(this.v[i] - gx * swirl - (density * 0.4 + this.heat[i]) * buoyancy * dt, -75, 75);
      }
    }
    this.project(iterations);
    this.advect(this.nextU, this.u, dt, Math.exp(-dt * 0.8));
    this.advect(this.nextV, this.v, dt, Math.exp(-dt * 0.8));
    [this.u, this.nextU] = [this.nextU, this.u];
    [this.v, this.nextV] = [this.nextV, this.v];
    this.project(iterations);
    this.advect(this.nextDensity, this.density, dt, Math.exp(-dt * (mode === 'fire' ? 0.85 : 0.42)));
    this.advect(this.nextHeat, this.heat, dt, Math.exp(-dt * 1.8));
    [this.density, this.nextDensity] = [this.nextDensity, this.density];
    [this.heat, this.nextHeat] = [this.nextHeat, this.heat];
  }
}

export class FluidFace {
  constructor(tracker) {
    this.tracker = tracker;
    this.mode = 'smoke';
    this.quality = 100;
    this.lastQualityChange = 0;
    this.grid = null;
    this.elapsed = 0;
    this.renderTime = 0;
    this.palette = [];
    this.clear();
  }

  clear() {
    this.grid = null;
    this.elapsed = 0;
    this.palette = this.makePalette();
  }

  makePalette() {
    const stops = colors[this.mode];
    return Array.from({ length: 64 }, (_, i) => {
      const position = i / 63 * 3, index = Math.min(2, position | 0), t = position - index;
      return `rgb(${stops[index].map((c, channel) => Math.round(c + (stops[index + 1][channel] - c) * t)).join(',')})`;
    });
  }

  fit(aspect, now) {
    const width = this.quality, height = Math.max(45, Math.round(width / aspect));
    if (this.grid?.width === width && this.grid?.height === height) return;
    const old = this.grid;
    this.grid = new FluidGrid(width, height);
    if (old) {
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x, ox = x * old.width / width, oy = y * old.height / height;
          for (const field of ['density', 'heat', 'u', 'v']) {
            const scale = field === 'u' ? width / old.width : field === 'v' ? height / old.height : 1;
            this.grid[field][i] = old.sample(old[field], ox, oy) * scale;
          }
        }
      }
    }
    this.lastQualityChange = now;
  }

  inject(dt, strength, time) {
    const points = this.tracker.points;
    if (points.length < 468 || strength === 0) return;
    const grid = this.grid, w = grid.width, h = grid.height;
    const faceWidth = Math.abs(points[234].x - points[454].x) * w;
    const radius = clamp(faceWidth * 0.055, 1.1, 3.8);
    const energy = this.tracker.energy;
    const nose = points[1];
    for (let id = 0; id < 468; id += 3) {
      const p = points[id];
      const x = p.x * (w - 1), y = p.y * (h - 1);
      const grain = 0.65 + 0.35 * Math.sin(id * 2.4 + time * 5);
      const amount = dt * strength * grain * (1.6 + energy * 1.8);
      const heat = amount * (this.mode === 'fire' ? 1.7 : 0.6);
      const vx = (p.vx * w * 0.55 + (p.x - nose.x) * w * energy * 0.8) * dt * 5;
      const vy = (p.vy * h * 0.55 + (p.y - nose.y) * h * energy * 0.8) * dt * 5;
      grid.splat(x, y, radius, amount, heat, vx, vy);
    }
    if (this.tracker.jaw > 0.12) {
      const mouth = points[13];
      grid.splat(mouth.x * w, mouth.y * h, radius * 1.8, dt * strength * this.tracker.jaw * 12, dt * strength * this.tracker.jaw * 8, mouth.vx * w * dt * 3, -dt * this.tracker.jaw * 18);
    }
  }

  render(ctx, width, height, view) {
    const { grid } = this, w = grid.width, h = grid.height;
    const cell = Math.max(5, Math.round(view.w / (width < 600 ? 90 : 155)));
    const cols = Math.ceil(view.w / cell), rows = Math.ceil(view.h / cell);
    const stepX = w / cols, stepY = h / rows;
    const density = grid.density, heat = grid.heat;
    const buckets = Array.from({ length: 64 }, () => []);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const gx = (x + 0.5) * stepX, gy = (y + 0.5) * stepY;
        const d = grid.sample(density, gx, gy);
        if (d < 0.015) continue;
        const t = grid.sample(heat, gx, gy);
        const shade = grid.sample(density, gx - 1.5, gy - 2) + 0.45 * grid.sample(density, gx - 3, gy - 4);
        const opacity = 1 - Math.exp(-d * 1.2);
        const light = clamp(0.55 + (d - shade) * 0.55, 0.12, 1.35);
        const emission = this.mode === 'fire' ? 1 - Math.exp(-t * 0.7) : 0;
        const luminance = clamp(opacity * light + emission * 0.66, 0, 1);
        const ch = ramp[clamp(Math.floor(luminance * (ramp.length - 1) + 0.7), 0, ramp.length - 1)];
        if (ch === ' ') continue;
        const color = clamp(Math.floor((this.mode === 'fire' ? opacity * 0.3 + emission * 0.7 : luminance) * 63), 0, 63);
        buckets[color].push([ch, view.x + x * cell, view.y + y * cell]);
      }
    }
    ctx.fillStyle = '#020408'; ctx.fillRect(0, 0, width, height);
    ctx.font = `${Math.round(cell * 1.15)}px monospace`;
    ctx.textBaseline = 'top';
    for (let i = 0; i < buckets.length; i++) {
      ctx.fillStyle = this.palette[i];
      for (const [ch, x, y] of buckets[i]) ctx.fillText(ch, x, y);
    }
  }

  draw(ctx, width, height, video, dt, now, strength) {
    const start = performance.now();
    const aspect = video.videoWidth / video.videoHeight || 4 / 3;
    const w = Math.min(width, height * aspect), h = w / aspect;
    const view = { x: (width - w) / 2, y: (height - h) / 2, w, h };
    this.fit(aspect, now);
    this.elapsed += dt;
    if (this.elapsed >= 1 / 30) {
      const step = Math.min(this.elapsed, 0.07);
      this.elapsed = 0;
      this.inject(step, strength, now / 1000);
      this.grid.step(step, this.mode, now / 1000, this.quality <= 72 ? 8 : 12);
    }
    this.render(ctx, width, height, view);
    this.renderTime = this.renderTime * 0.92 + (performance.now() - start) * 0.08;
    if (now - this.lastQualityChange > 4500) {
      if (this.renderTime > 21 && this.quality > 64) this.quality -= 12;
      else if (this.renderTime < 8 && this.quality < 112) this.quality += 12;
    }
  }
}
