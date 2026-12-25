// Real-time look-dev pipeline for zhyz-travel (Three.js r174 WebGL2).
// Domain tables drive lighting presets, quality tiers, calibrated PBR scales,
// diagnostic passes, and controlled A/B look-dev experiments.
(() => {
  const URL_PARAMS = (() => {
    try {
      return new URLSearchParams(window.location.search || "");
    } catch {
      return new URLSearchParams();
    }
  })();

  function parseEnumParam(name, allowed, fallback) {
    const val = (URL_PARAMS.get(name) || "").trim().toLowerCase();
    return allowed.includes(val) ? val : fallback;
  }

  const EXP_FLAGS = {
    debugPass: parseEnumParam("debugPass", ["albedo", "normal", "roughness", "value", "final"], ""),
    calibBalls: URL_PARAMS.get("calibBalls") === "1",
    expOcclusion: parseEnumParam("expOcclusion", ["none", "analytic", "gtao"], "analytic"),
    expStyle: parseEnumParam("expStyle", ["raw", "stylized"], "stylized"),
    expFog: parseEnumParam("expFog", ["legacy", "height"], "height"),
  };

  const DAY_PRESET_RAW = {
    sunColor: 0xffe8c4,
    sunIntensity: 3.65,
    hemiSky: 0xa8ccfa,
    hemiGround: 0x8a755d,
    hemiIntensity: 0.48,
    exposure: 1.15,
    envIntensity: 0.74,
    fogColor: 0xc8ddf2,
    fogDensity: 0.00165,
    clearColor: 0x94c0ea,
    floorColor: 0x929886,
    sssStrength: 0.46,
    bloomStrength: 0.22,
    bloomThreshold: 0.92,
    vibrance: 0.11,
    sky: {
      zenith: [0.042, 0.22, 0.67],
      horizon: [0.72, 0.84, 0.95],
      ground: [0.38, 0.40, 0.40],
      sunColor: [1.0, 0.91, 0.72],
      mieStrength: 0.68,
      cloudOpacity: 0.30,
    },
  };

  // Overwatch-aligned daylight: luminous warm-gold key + clean sky-blue shadow fill (target 2.5:1–3.5:1 key/fill).
  const DAY_PRESET_STYLIZED = {
    sunColor: 0xffefd6,
    sunIntensity: 4.45,
    hemiSky: 0x8ec0ff,
    hemiGround: 0x8a7560,
    hemiIntensity: 0.34,
    exposure: 1.10,
    envIntensity: 0.40,
    fogColor: 0xbcd8f5,
    fogDensity: 0.00175,
    clearColor: 0x8ec0ef,
    floorColor: 0x8c9484,
    sssStrength: 0.48,
    bloomStrength: 0.20,
    bloomThreshold: 0.94,
    vibrance: 0.14,
    sky: {
      zenith: [0.036, 0.21, 0.69],
      horizon: [0.70, 0.85, 0.97],
      ground: [0.37, 0.40, 0.41],
      sunColor: [1.0, 0.93, 0.76],
      mieStrength: 0.72,
      cloudOpacity: 0.30,
    },
  };

  const TIME_PRESETS = {
    day: EXP_FLAGS.expStyle === "stylized" ? DAY_PRESET_STYLIZED : DAY_PRESET_RAW,
    night: {
      sunColor: 0x7ba6ec,
      sunIntensity: 0.38,
      hemiSky: 0x264069,
      hemiGround: 0x192230,
      hemiIntensity: 0.30,
      exposure: 0.98,
      envIntensity: 0.45,
      fogColor: 0x152236,
      fogDensity: 0.00335,
      clearColor: 0x131f33,
      floorColor: 0x3b4450,
      sssStrength: 0.0,
      bloomStrength: 0.34,
      bloomThreshold: 0.78,
      vibrance: 0.04,
      sky: null,
    },
    siege: {
      sunColor: 0xffe2be,
      sunIntensity: 2.05,
      hemiSky: 0x8aa2b8,
      hemiGround: 0x58534d,
      hemiIntensity: 0.56,
      exposure: 1.02,
      envIntensity: 0.92,
      fogColor: 0x637987,
      fogDensity: null,
      clearColor: 0x637987,
      floorColor: 0x767d75,
      sssStrength: 0.20,
      bloomStrength: 0.18,
      bloomThreshold: 0.95,
      vibrance: 0.04,
      sky: {
        zenith: [0.15, 0.25, 0.38],
        horizon: [0.51, 0.59, 0.65],
        ground: [0.27, 0.30, 0.33],
        sunColor: [1.0, 0.85, 0.66],
        mieStrength: 0.34,
        cloudOpacity: 0.42,
      },
    },
  };

  const QUALITY_TIERS = {
    0: {
      label: "high",
      post: true,
      msaaSamples: 4,
      nearShadow: true,
      nearShadowSize: 2048,
      nearHalfExtent: 20,
      contactShadow: false,
    },
    1: {
      label: "balanced",
      post: false,
      msaaSamples: 0,
      nearShadow: true,
      nearShadowSize: 1024,
      nearHalfExtent: 14,
      contactShadow: false,
    },
    2: {
      label: "smooth",
      post: false,
      msaaSamples: 0,
      nearShadow: false,
      nearShadowSize: 0,
      nearHalfExtent: 0,
      contactShadow: true,
    },
    3: {
      label: "near",
      post: false,
      msaaSamples: 0,
      nearShadow: false,
      nearShadowSize: 0,
      nearHalfExtent: 0,
      contactShadow: true,
    },
  };

  const MATERIAL_RULES = [
    {
      pattern: /Glass|Window|ClearPane|AutoGlass|Pond|Water|Reflect|Frost/i,
      roughness: 0.06,
      metalness: 0.18,
      envMapIntensity: 1.85,
      glass: true,
    },
    {
      pattern: /Patina/i,
      roughness: 0.42,
      metalness: 0.52,
      envMapIntensity: 1.05,
    },
    {
      pattern: /Bronze|GateBronze|Dome|Scroll/i,
      roughness: 0.30,
      metalness: 0.68,
      envMapIntensity: 1.15,
    },
    {
      pattern: /Gold|HonourGold|Brass/i,
      roughness: 0.36,
      metalness: 0.28,
      envMapIntensity: 1.5,
    },
    {
      pattern: /Metal|Alloy|Alumin|Silver|Frame|Rail|Steel|Stainless|Zinc|Brushed|Truss|Sword|Blade|Chrome|Pipe/i,
      roughness: 0.26,
      metalness: 0.82,
      envMapIntensity: 1.35,
    },
    {
      pattern: /Pave|Path|Court|Tile|Terrazzo|Porcelain|Marble|Limestone|Plinth|Floor|Aisle|Corridor|Steps|StepStone|Tread|Track|Asphalt|Play|Solar/i,
      roughness: 0.46,
      metalness: 0.02,
      envMapIntensity: 1.08,
    },
    {
      pattern: /Leaf|Foliage|Hedge|Grass|Greens|Turf|Garden|Bush|Palm|Canopy|Shrub|Plant|Fern|Sage/i,
      roughness: 0.72,
      metalness: 0.0,
      envMapIntensity: 0.88,
      sss: true,
      foliage: true,
    },
    {
      pattern: /Brick|Clay|Wall|Stone|Rock|Stucco|Peach|Dado|CapStone|Eaves|Concrete|Plaster|Roof|Trunk|Bole|Slate|Rust/i,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.88,
    },
  ];

  const PBR_PACK_NAMES = [
    "red_brick_03",
    "rectangular_paving",
    "red_brick_pavers",
    "square_tiles",
    "clay_roof_tiles_02",
    "leafy_grass",
    "painted_plaster_wall",
    "asphalt_02",
    "metal_plate_02",
    "bark_brown_01",
  ];

  // Domain table mapping campus GLB material names to CC0 Poly Haven 512x512 PBR packs
  // with exact physically calibrated uvScale from tools/glb_uv_audit.json.
  const PBR_PACK_ASSIGNMENTS = {
    Brick: { pack: "red_brick_03", role: "wall", tintStrength: 0.94, uvScale: 1.60 },
    Peach: { pack: "red_brick_03", role: "wall", tintStrength: 0.96, uvScale: 0.80 },
    PeachDeep: { pack: "red_brick_03", role: "wall", tintStrength: 0.96, uvScale: 0.80 },
    ArtsPink: { pack: "red_brick_03", role: "wall", tintStrength: 0.96, uvScale: 0.80 },

    Pave: { pack: "rectangular_paving", role: "ground", tintStrength: 0.92, uvScale: 1.28 },
    Pave2: { pack: "rectangular_paving", role: "ground", tintStrength: 0.92, uvScale: 1.40 },
    WestPaver: { pack: "rectangular_paving", role: "ground", tintStrength: 0.92, uvScale: 1.13 },
    Path: { pack: "rectangular_paving", role: "ground", tintStrength: 0.92, uvScale: 1.28 },
    Court: { pack: "rectangular_paving", role: "ground", tintStrength: 0.92, uvScale: 2.00 },

    RoseTile: { pack: "red_brick_pavers", role: "ground", tintStrength: 0.94, uvScale: 0.85 },
    FloorTile: { pack: "red_brick_pavers", role: "ground", tintStrength: 0.94, uvScale: 3.20 },

    GreyTile: { pack: "square_tiles", role: "wall", tintStrength: 0.94, uvScale: 0.71 },
    WashTile: { pack: "square_tiles", role: "wall", tintStrength: 0.94, uvScale: 0.71 },
    Porcelain: { pack: "square_tiles", role: "wall", tintStrength: 0.94, uvScale: 0.71 },

    Roof: { pack: "clay_roof_tiles_02", role: "wall", tintStrength: 0.94, uvScale: 1.18 },

    Hedge: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.66 },
    Hedge2: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 2.58 },
    Hedge3: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.34 },
    Grass: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 2.57 },
    Turf: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 2.57 },
    Garden: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 2.58 },
    Foliage: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.30 },
    Foliage2: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.45 },
    LeafLight: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.27 },
    LeafShade: { pack: "leafy_grass", role: "foliage", tintStrength: 0.95, uvScale: 10.26 },

    Stucco: { pack: "painted_plaster_wall", role: "wall", tintStrength: 0.94, uvScale: 0.51 },
    Limestone: { pack: "painted_plaster_wall", role: "wall", tintStrength: 0.94, uvScale: 1.48 },
    Plinth: { pack: "painted_plaster_wall", role: "wall", tintStrength: 0.94, uvScale: 1.48 },
    GrayStone: { pack: "painted_plaster_wall", role: "wall", tintStrength: 0.94, uvScale: 1.48 },
    ArtsStone: { pack: "painted_plaster_wall", role: "wall", tintStrength: 0.94, uvScale: 0.51 },
    Terrazzo: { pack: "painted_plaster_wall", role: "ground", tintStrength: 0.94, uvScale: 1.48 },

    Asphalt: { pack: "asphalt_02", role: "ground", tintStrength: 0.92, uvScale: 1.23 },
    Track: { pack: "asphalt_02", role: "ground", tintStrength: 0.94, uvScale: 1.23 },

    Bronze: { pack: "metal_plate_02", role: "metal", tintStrength: 0.96, uvScale: 1.87 },
    Patina: { pack: "metal_plate_02", role: "metal", tintStrength: 0.96, uvScale: 1.87 },
    Dome: { pack: "metal_plate_02", role: "metal", tintStrength: 0.96, uvScale: 1.88 },

    Trunk: { pack: "bark_brown_01", role: "bark", tintStrength: 0.94, uvScale: 12.02 },
    Bole: { pack: "bark_brown_01", role: "bark", tintStrength: 0.94, uvScale: 12.02 },
  };

  // Overwatch Stylized PBR value-hierarchy bounds (linear reflectance).
  const STYLIZED_ROLE_BOUNDS = {
    ground: { minLin: 0.09, maxLin: 0.34, contrast: 0.66, sat: 0.94 },
    wall: { minLin: 0.11, maxLin: 0.54, contrast: 0.82, sat: 1.02 },
    foliage: { minLin: 0.06, maxLin: 0.36, contrast: 0.84, sat: 1.10 },
    metal: { minLin: 0.08, maxLin: 0.56, contrast: 0.88, sat: 1.04 },
    bark: { minLin: 0.07, maxLin: 0.38, contrast: 0.82, sat: 1.00 },
  };

  // Precomputed sRGB <-> linear LUTs for fast stylized albedo processing.
  const SRGB_TO_LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    SRGB_TO_LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  function linToSrgbByte(v) {
    const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.round(s * 255)));
  }

  const pbrPacks = new Map();
  const pbrMeanCache = new WeakMap();
  const stylizedPackCache = new WeakMap();
  let pbrLoadPromise = null;
  let pbrMaterialsUpgraded = 0;

  function loadImageAsync(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${url}`));
      img.src = url;
    });
  }

  window.__campusLookDevLoadPbrPacks = function loadPbrPacks() {
    if (pbrLoadPromise) return pbrLoadPromise;
    pbrLoadPromise = Promise.all(
      PBR_PACK_NAMES.map(async name => {
        try {
          const [diff, nor, arm] = await Promise.all([
            loadImageAsync(`pbr/${name}/diff.jpg`),
            loadImageAsync(`pbr/${name}/nor.jpg`),
            loadImageAsync(`pbr/${name}/arm.jpg`),
          ]);
          pbrPacks.set(name, { diff, nor, arm });
        } catch {
          // Graceful degradation: skip failed pack without blocking boot.
        }
      })
    ).then(() => pbrPacks.size);
    return pbrLoadPromise;
  };

  let sampleCanvas = null;
  let sampleCtx = null;
  function sampleMeanRgb(img) {
    const cached = pbrMeanCache.get(img);
    if (cached) return cached;
    if (!sampleCanvas) {
      sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = 16;
      sampleCanvas.height = 16;
      sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    }
    sampleCtx.clearRect(0, 0, 16, 16);
    sampleCtx.drawImage(img, 0, 0, 16, 16);
    const px = sampleCtx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
    }
    const mean = [r / 256, g / 256, b / 256];
    pbrMeanCache.set(img, mean);
    return mean;
  }

  // Fast separable 5-tap edge-preserving bilateral filter on 256x256 albedo (tileable wrap).
  function getStylizedBaseImage(srcDiffImg) {
    const cached = stylizedPackCache.get(srcDiffImg);
    if (cached) return cached;
    const S = 256;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(srcDiffImg, 0, 0, S, S);
    const imgData = ctx.getImageData(0, 0, S, S);
    const src = imgData.data;
    const tmp = new Uint8ClampedArray(src.length);
    const out = new Uint8ClampedArray(src.length);
    const mask = S - 1;
    const wSpatial = [0.14, 0.22, 0.28, 0.22, 0.14];
    const invTwoSigma2 = 1 / (2 * 28 * 28);

    // Horizontal pass
    for (let y = 0; y < S; y++) {
      const row = y * S;
      for (let x = 0; x < S; x++) {
        const ci = (row + x) * 4;
        const cr = src[ci], cg = src[ci + 1], cb = src[ci + 2];
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let k = -2; k <= 2; k++) {
          const nx = (x + k) & mask;
          const ni = (row + nx) * 4;
          const dr = src[ni] - cr, dg = src[ni + 1] - cg, db = src[ni + 2] - cb;
          const d2 = dr * dr + dg * dg + db * db;
          const w = wSpatial[k + 2] * Math.exp(-d2 * invTwoSigma2);
          sr += src[ni] * w;
          sg += src[ni + 1] * w;
          sb += src[ni + 2] * w;
          sw += w;
        }
        tmp[ci] = sr / sw;
        tmp[ci + 1] = sg / sw;
        tmp[ci + 2] = sb / sw;
        tmp[ci + 3] = 255;
      }
    }
    // Vertical pass
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const ci = (y * S + x) * 4;
        const cr = tmp[ci], cg = tmp[ci + 1], cb = tmp[ci + 2];
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let k = -2; k <= 2; k++) {
          const ny = (y + k) & mask;
          const ni = (ny * S + x) * 4;
          const dr = tmp[ni] - cr, dg = tmp[ni + 1] - cg, db = tmp[ni + 2] - cb;
          const d2 = dr * dr + dg * dg + db * db;
          const w = wSpatial[k + 2] * Math.exp(-d2 * invTwoSigma2);
          sr += tmp[ni] * w;
          sg += tmp[ni + 1] * w;
          sb += tmp[ni + 2] * w;
          sw += w;
        }
        out[ci] = sr / sw;
        out[ci + 1] = sg / sw;
        out[ci + 2] = sb / sw;
        out[ci + 3] = 255;
      }
    }
    imgData.data.set(out);
    ctx.putImageData(imgData, 0, 0);
    stylizedPackCache.set(srcDiffImg, c);
    return c;
  }

  function buildColorMatchedAlbedo(srcDiffImg, origGlbImg, strength = 0.94, role = "wall", stylized = false) {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const baseImg = stylized ? getStylizedBaseImage(srcDiffImg) : srcDiffImg;
    ctx.drawImage(baseImg, 0, 0, size, size);
    if (!origGlbImg) return canvas;

    const origMean = sampleMeanRgb(origGlbImg);
    const srcMean = sampleMeanRgb(srcDiffImg);
    const ratio = [0, 1, 2].map(c => {
      const raw = origMean[c] / Math.max(srcMean[c], 12);
      const clamped = Math.min(1.85, Math.max(0.45, raw));
      return 1.0 + (clamped - 1.0) * strength;
    });

    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    const rr = ratio[0], rg = ratio[1], rb = ratio[2];

    if (!stylized) {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.min(255, Math.round(d[i] * rr));
        d[i + 1] = Math.min(255, Math.round(d[i + 1] * rg));
        d[i + 2] = Math.min(255, Math.round(d[i + 2] * rb));
      }
    } else {
      const bounds = STYLIZED_ROLE_BOUNDS[role] || STYLIZED_ROLE_BOUNDS.wall;
      // Compute target mean in linear space for contrast compression
      const mR = SRGB_TO_LIN[Math.min(255, Math.round(origMean[0]))];
      const mG = SRGB_TO_LIN[Math.min(255, Math.round(origMean[1]))];
      const mB = SRGB_TO_LIN[Math.min(255, Math.round(origMean[2]))];
      const mLum = Math.max(0.02, 0.2126 * mR + 0.7152 * mG + 0.0722 * mB);
      // Softly remap mean luminance into Overwatch physical reflectance window
      const targetMeanLum = Math.min(bounds.maxLin * 0.90, Math.max(bounds.minLin * 1.15, mLum));
      const meanGain = targetMeanLum / mLum;
      const contrast = bounds.contrast;
      const sat = bounds.sat;
      const minL = bounds.minLin;
      const maxL = bounds.maxLin;

      for (let i = 0; i < d.length; i += 4) {
        const lr = SRGB_TO_LIN[Math.min(255, Math.round(d[i] * rr))];
        const lg = SRGB_TO_LIN[Math.min(255, Math.round(d[i + 1] * rg))];
        const lb = SRGB_TO_LIN[Math.min(255, Math.round(d[i + 2] * rb))];
        // Compress local micro-contrast toward the material's mean color
        let cr = (mR + (lr - mR) * contrast) * meanGain;
        let cg = (mG + (lg - mG) * contrast) * meanGain;
        let cb = (mB + (lb - mB) * contrast) * meanGain;
        // Saturation & linear reflectance clamp
        const lum = Math.max(0.001, 0.2126 * cr + 0.7152 * cg + 0.0722 * cb);
        cr = Math.max(0, lum + (cr - lum) * sat);
        cg = Math.max(0, lum + (cg - lum) * sat);
        cb = Math.max(0, lum + (cb - lum) * sat);
        const clampedLum = Math.min(maxL, Math.max(minL, lum));
        const scale = clampedLum / lum;
        d[i] = linToSrgbByte(cr * scale);
        d[i + 1] = linToSrgbByte(cg * scale);
        d[i + 2] = linToSrgbByte(cb * scale);
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  function createLinearPackTexture(TextureCtor, img, templateTex, uvScale) {
    const tex = new TextureCtor(img);
    tex.colorSpace = "";
    tex.flipY = false;
    if (templateTex) {
      tex.wrapS = templateTex.wrapS;
      tex.wrapT = templateTex.wrapT;
    }
    if (uvScale && uvScale !== 1) {
      tex.repeat.set(uvScale, uvScale);
    }
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  function matchMaterialRule(name) {
    if (!name) return null;
    for (let i = 0; i < MATERIAL_RULES.length; i++) {
      if (MATERIAL_RULES[i].pattern.test(name)) return MATERIAL_RULES[i];
    }
    return null;
  }

  function applyRuleToMaterial(mat) {
    if (!mat || !mat.isMeshStandardMaterial) return null;
    const rule = matchMaterialRule(mat.name);
    if (!rule) return null;
    mat.roughness = rule.roughness;
    mat.metalness = rule.metalness;
    mat.envMapIntensity = rule.envMapIntensity;
    mat.userData = mat.userData || {};
    mat.userData.__lookDevPbr = true;
    mat.userData.__lookDevBaseEnv = rule.envMapIntensity;
    return rule;
  }

  // Run before yl() merges glTF geometries so coating attributes and PBR arrays capture upgraded textures & uvScales.
  window.__campusLookDevPreMerge = function preMergeUpgrade(root) {
    if (!root || typeof root.traverse !== "function") return 0;
    const seen = new Set();
    const albedoCache = new Map();
    const normalTexCache = new Map();
    const armTexCache = new Map();
    const stylized = EXP_FLAGS.expStyle === "stylized";
    let upgraded = 0;
    pbrMaterialsUpgraded = 0;

    root.traverse(obj => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || seen.has(m)) continue;
        seen.add(m);

        // Strip broken glTF normal maps that point to the sRGB diffuse image.
        if (m.normalMap && m.map && m.normalMap.image === m.map.image) {
          m.normalMap = null;
        }

        if (applyRuleToMaterial(m)) upgraded++;

        const assignment = PBR_PACK_ASSIGNMENTS[m.name];
        const pack = assignment ? pbrPacks.get(assignment.pack) : null;
        if (!pack || !m.isMeshStandardMaterial) continue;

        const uvScale = assignment.uvScale ?? 1.0;
        const role = assignment.role || "wall";
        m.userData = m.userData || {};
        m.userData.__lookDevNormalImg = pack.nor;
        m.userData.__lookDevArmImg = pack.arm;
        m.userData.__lookDevPack = assignment.pack;
        m.userData.__lookDevUvScale = uvScale;

        if (m.map && m.map.image) {
          const origImg = m.map.image;
          // Key by pack + role + uvScale so layers with distinct uvScale never collide in diffuseMap.
          const cacheKey = `${assignment.pack}:${role}:${uvScale.toFixed(2)}`;
          let byOrig = albedoCache.get(cacheKey);
          if (!byOrig) {
            byOrig = new WeakMap();
            albedoCache.set(cacheKey, byOrig);
          }
          let matchedCanvas = byOrig.get(origImg);
          if (!matchedCanvas) {
            matchedCanvas = buildColorMatchedAlbedo(
              pack.diff,
              origImg,
              assignment.tintStrength ?? 0.94,
              role,
              stylized
            );
            byOrig.set(origImg, matchedCanvas);
          }
          m.map.image = matchedCanvas;
          m.map.flipY = false;
          m.map.repeat.set(uvScale, uvScale);
          m.map.needsUpdate = true;

          // Attach real Three.js normalMap and roughnessMap for meshes that stay unmerged.
          const TexCtor = m.map.constructor;
          if (typeof TexCtor === "function") {
            const texKey = `${assignment.pack}:${uvScale.toFixed(2)}`;
            let nTex = normalTexCache.get(texKey);
            if (!nTex) {
              nTex = createLinearPackTexture(TexCtor, pack.nor, m.map, uvScale);
              normalTexCache.set(texKey, nTex);
            }
            let aTex = armTexCache.get(texKey);
            if (!aTex) {
              aTex = createLinearPackTexture(TexCtor, pack.arm, m.map, uvScale);
              armTexCache.set(texKey, aTex);
            }
            m.normalMap = nTex;
            m.roughnessMap = aTex;
          }
        }
        pbrMaterialsUpgraded++;
      }
    });
    return upgraded;
  };

  // Build parallel linear-space normal + ARM DataArrayTextures + per-layer uvScales aligned 1:1 with diffuse layer indices.
  let builtNormalLayers = 0;
  let builtNormalTotalLayers = 0;
  let builtArmLayers = 0;
  let builtUvScaleCount = 0;
  window.__campusLookDevBuildPbrArrays = function buildPbrArrays(
    diffuseBySize,
    normalBySize,
    armBySize,
    uvScaleBySize,
    DataArrayTexture,
    RepeatWrapping,
    LinearFilter,
    LinearMipmapLinearFilter
  ) {
    const normalArrays = new Map();
    const armArrays = new Map();
    const uvScales = new Map();
    builtNormalLayers = 0;
    builtNormalTotalLayers = 0;
    builtArmLayers = 0;
    builtUvScaleCount = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    for (const [size, diffuseMap] of diffuseBySize) {
      const normals = normalBySize?.get(size);
      const arms = armBySize?.get(size);
      const scalesMap = uvScaleBySize?.get(size);
      canvas.width = canvas.height = size;
      const layerBytes = size * size * 4;
      const normData = new Uint8Array(layerBytes * diffuseMap.size);
      const armData = new Uint8Array(layerBytes * diffuseMap.size);
      const scaleArr = new Float32Array(64).fill(1.0);
      let normCount = 0;
      let armCount = 0;

      for (const [diffImg, layerIdx] of diffuseMap) {
        const offset = layerIdx * layerBytes;
        const uvS = scalesMap?.get(diffImg);
        if (uvS != null && layerIdx < 64) {
          scaleArr[layerIdx] = uvS;
          builtUvScaleCount++;
        }

        const normImg = normals?.get(diffImg) || null;
        if (normImg) {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(normImg, 0, 0, size, size);
          normData.set(ctx.getImageData(0, 0, size, size).data, offset);
          normCount++;
          builtNormalLayers++;
        } else {
          for (let p = offset, end = offset + layerBytes; p < end; p += 4) {
            normData[p] = 128;
            normData[p + 1] = 128;
            normData[p + 2] = 255;
            normData[p + 3] = 255;
          }
        }

        const armImg = arms?.get(diffImg) || null;
        if (armImg) {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(armImg, 0, 0, size, size);
          armData.set(ctx.getImageData(0, 0, size, size).data, offset);
          armCount++;
          builtArmLayers++;
        } else {
          for (let p = offset, end = offset + layerBytes; p < end; p += 4) {
            armData[p] = 255;
            armData[p + 1] = 200;
            armData[p + 2] = 0;
            armData[p + 3] = 0;
          }
        }
        builtNormalTotalLayers++;
      }

      const normTex = new DataArrayTexture(normData, size, size, diffuseMap.size);
      normTex.colorSpace = "";
      normTex.anisotropy = 4;
      normTex.wrapS = normTex.wrapT = RepeatWrapping;
      normTex.magFilter = LinearFilter;
      normTex.minFilter = LinearMipmapLinearFilter;
      normTex.generateMipmaps = true;
      normTex.needsUpdate = true;
      normTex.userData = { normalLayerCount: normCount, totalLayerCount: diffuseMap.size };
      normalArrays.set(size, normTex);

      const armTex = new DataArrayTexture(armData, size, size, diffuseMap.size);
      armTex.colorSpace = "";
      armTex.anisotropy = 4;
      armTex.wrapS = armTex.wrapT = RepeatWrapping;
      armTex.magFilter = LinearFilter;
      armTex.minFilter = LinearMipmapLinearFilter;
      armTex.generateMipmaps = true;
      armTex.needsUpdate = true;
      armTex.userData = { armLayerCount: armCount, totalLayerCount: diffuseMap.size };
      armArrays.set(size, armTex);

      uvScales.set(size, scaleArr);
    }
    return { normalArrays, armArrays, uvScales };
  };

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function buildProceduralEnvMap(THREE, sunDir, isNight) {
    const W = 512;
    const H = 256;
    const data = new Uint8Array(W * H * 4);
    const sx = sunDir.x;
    const sy = sunDir.y;
    const sz = sunDir.z;

    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      const theta = v * Math.PI;
      const sinT = Math.sin(theta);
      // DataTexture has flipY=false: y=0 (v=0) is nadir (-Y), y=H-1 (v=1) is zenith (+Y)
      const dy = -Math.cos(theta);

      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W;
        const phi = (u - 0.5) * Math.PI * 2;
        const dx = sinT * Math.cos(phi);
        const dz = sinT * Math.sin(phi);
        const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);

        let r, g, b;
        if (!isNight) {
          if (dy >= 0) {
            const h = Math.pow(dy, 0.58);
            // Clean sky-blue zenith -> soft luminous horizon (calibrated so IBL fill doesn't wash out shadows)
            r = 0.78 * (1 - h) + 0.34 * h;
            g = 0.84 * (1 - h) + 0.56 * h;
            b = 0.92 * (1 - h) + 0.88 * h;
            const mie = Math.pow(sunDot, 6) * 0.32;
            const lobe = Math.pow(sunDot, 90) * 2.2;
            r += mie * 1.05 + lobe * 1.04;
            g += mie * 0.92 + lobe * 0.92;
            b += mie * 0.70 + lobe * 0.72;
          } else {
            // Subtle warm sunlit stone/plaza ground bounce below horizon
            const gMix = Math.pow(-dy, 0.55);
            r = 0.52 * (1 - gMix) + 0.28 * gMix;
            g = 0.49 * (1 - gMix) + 0.26 * gMix;
            b = 0.44 * (1 - gMix) + 0.23 * gMix;
          }
        } else {
          if (dy >= 0) {
            const h = Math.pow(dy, 0.55);
            r = 0.11 * (1 - h) + 0.03 * h;
            g = 0.16 * (1 - h) + 0.06 * h;
            b = 0.28 * (1 - h) + 0.16 * h;
            const moon = Math.pow(sunDot, 28) * 0.45;
            const glow = Math.exp(-dy * 9.0) * 0.14;
            r += moon * 0.7 + glow * 1.0;
            g += moon * 0.82 + glow * 0.72;
            b += moon * 1.0 + glow * 0.42;
          } else {
            const gMix = Math.pow(-dy, 0.6);
            r = 0.14 * (1 - gMix) + 0.05 * gMix;
            g = 0.13 * (1 - gMix) + 0.06 * gMix;
            b = 0.16 * (1 - gMix) + 0.09 * gMix;
          }
        }

        const idx = (y * W + x) * 4;
        data[idx] = Math.round(clamp01(r) * 255);
        data[idx + 1] = Math.round(clamp01(g) * 255);
        data[idx + 2] = Math.round(clamp01(b) * 255);
        data[idx + 3] = 255;
      }
    }

    const tex = new THREE.DataTexture(data, W, H);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  function createAtmosphericSkyMaterial(THREE, sunDir) {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uZenith: { value: new THREE.Vector3(0.055, 0.235, 0.64) },
        uHorizon: { value: new THREE.Vector3(0.68, 0.83, 0.96) },
        uGround: { value: new THREE.Vector3(0.34, 0.39, 0.42) },
        uSunColor: { value: new THREE.Vector3(1.0, 0.94, 0.78) },
        uMieStrength: { value: 0.58 },
        uCloudOpacity: { value: 0.28 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position.z = gl_Position.w;
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunColor;
        uniform float uMieStrength;
        uniform float uCloudOpacity;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * vnoise(p);
            p = m * p * 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float elev = max(d.y, 0.0);
          float rayleigh = pow(elev, 0.50);
          vec3 sky = mix(uHorizon, uZenith, rayleigh);

          float haze = exp(-abs(d.y) * 11.0);
          sky = mix(sky, uHorizon * 1.08, haze * 0.45);

          float cosTheta = max(dot(d, normalize(uSunDir)), 0.0);
          float mieWide = pow(cosTheta, 6.0) * 0.35 * uMieStrength;
          float mieTight = pow(cosTheta, 64.0) * 0.85 * uMieStrength;
          float sunDisc = smoothstep(0.99935, 0.99985, cosTheta) * 2.4;
          sky += uSunColor * (mieWide + mieTight + sunDisc) * smoothstep(-0.04, 0.08, d.y);

          if (d.y > 0.03 && uCloudOpacity > 0.001) {
            vec2 cuv = d.xz / (d.y + 0.22) * 1.45 + vec2(0.7, -0.4);
            float n = fbm(cuv);
            float n2 = fbm(cuv * 2.1 + vec2(3.1, 1.7));
            float cloud = smoothstep(0.50, 0.78, n * 0.72 + n2 * 0.28);
            float fade = smoothstep(0.03, 0.24, d.y) * (1.0 - smoothstep(0.72, 0.98, d.y) * 0.35);
            vec3 cloudCol = mix(uHorizon * 1.02, vec3(1.0, 0.98, 0.94), 0.65) + uSunColor * pow(cosTheta, 8.0) * 0.25;
            sky = mix(sky, cloudCol, cloud * fade * uCloudOpacity);
          }

          sky = mix(uGround, sky, smoothstep(-0.06, 0.02, d.y));
          gl_FragColor = vec4(sky, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }

  // Independent half-res non-MSAA Depth Prepass + 6-direction Horizon GTAO + depth-aware bilateral blur.
  function createGtaoPipeline(THREE, renderer) {
    const depthRt = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      samples: 0,
    });
    depthRt.depthTexture = new THREE.DepthTexture(1, 1);
    depthRt.depthTexture.minFilter = THREE.NearestFilter;
    depthRt.depthTexture.magFilter = THREE.NearestFilter;

    const rawRt = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    const blurRt = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    const depthOnlyMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const gtaoMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: depthRt.depthTexture },
        uTexel: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uNear: { value: 0.1 },
        uFar: { value: 1000.0 },
        uTanHalfFov: { value: 0.5 },
        uAspect: { value: 16 / 9 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform float uNear;
        uniform float uFar;
        uniform float uTanHalfFov;
        uniform float uAspect;

        float linearDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 0.0001);
        }

        vec3 viewPosFromUv(vec2 uv, float linZ) {
          vec2 ndc = uv * 2.0 - 1.0;
          return vec3(ndc.x * uAspect * uTanHalfFov * linZ, ndc.y * uTanHalfFov * linZ, -linZ);
        }

        void main() {
          float d0 = texture2D(tDepth, vUv).r;
          // Early-out on sky/far plane -> zero sky halos
          if (d0 >= 0.9999) {
            gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0);
            return;
          }
          float z0 = linearDepth(d0);
          vec3 P = viewPosFromUv(vUv, z0);

          // Edge-preserving view-space normal reconstruction via minimum depth gradient
          float zL = linearDepth(texture2D(tDepth, vUv - vec2(uTexel.x, 0.0)).r);
          float zR = linearDepth(texture2D(tDepth, vUv + vec2(uTexel.x, 0.0)).r);
          float zD = linearDepth(texture2D(tDepth, vUv - vec2(0.0, uTexel.y)).r);
          float zU = linearDepth(texture2D(tDepth, vUv + vec2(0.0, uTexel.y)).r);

          vec3 dPdx = (abs(zR - z0) < abs(z0 - zL))
            ? (viewPosFromUv(vUv + vec2(uTexel.x, 0.0), zR) - P)
            : (P - viewPosFromUv(vUv - vec2(uTexel.x, 0.0), zL));
          vec3 dPdy = (abs(zU - z0) < abs(z0 - zD))
            ? (viewPosFromUv(vUv + vec2(0.0, uTexel.y), zU) - P)
            : (P - viewPosFromUv(vUv - vec2(0.0, uTexel.y), zD));
          vec3 N = normalize(cross(dPdx, dPdy));
          if (dot(N, -P) < 0.0) N = -N;

          // World-space radius 1.5m projected to screen UV, clamped to prevent distant halos
          float worldRadius = 1.5;
          float uvRadius = clamp(worldRadius / max(z0 * uTanHalfFov * 2.0, 0.5), 0.004, 0.055);
          // Fade GTAO smoothly in far distance (> 90m)
          float distFade = smoothstep(110.0, 30.0, z0);

          // Interleaved spatial rotation per pixel
          vec2 pix = gl_FragCoord.xy;
          float noise = fract(52.9829189 * fract(dot(pix, vec2(0.06711056, 0.00583715))));
          float baseAngle = noise * 3.14159265;

          float occ = 0.0;
          const int DIRS = 6;
          for (int i = 0; i < DIRS; i++) {
            float ang = baseAngle + float(i) * (3.14159265 / float(DIRS));
            vec2 dir = vec2(cos(ang) / uAspect, sin(ang));
            float maxSinPos = 0.0;
            float maxSinNeg = 0.0;
            for (int s = 1; s <= 2; s++) {
              float frac = (float(s) - 0.35 + noise * 0.25) / 2.0;
              vec2 off = dir * (uvRadius * frac);

              vec2 uvP = vUv + off;
              float dP = texture2D(tDepth, uvP).r;
              if (dP < 0.9999) {
                vec3 vP = viewPosFromUv(uvP, linearDepth(dP)) - P;
                float len2 = dot(vP, vP);
                if (len2 > 0.0004 && len2 < worldRadius * worldRadius * 2.2) {
                  float invL = inversesqrt(len2);
                  float sinH = max(0.0, dot(vP * invL, N) - 0.10);
                  float fall = clamp(1.0 - len2 / (worldRadius * worldRadius * 2.2), 0.0, 1.0);
                  maxSinPos = max(maxSinPos, sinH * fall);
                }
              }

              vec2 uvN = vUv - off;
              float dN = texture2D(tDepth, uvN).r;
              if (dN < 0.9999) {
                vec3 vN = viewPosFromUv(uvN, linearDepth(dN)) - P;
                float len2 = dot(vN, vN);
                if (len2 > 0.0004 && len2 < worldRadius * worldRadius * 2.2) {
                  float invL = inversesqrt(len2);
                  float sinH = max(0.0, dot(vN * invL, N) - 0.10);
                  float fall = clamp(1.0 - len2 / (worldRadius * worldRadius * 2.2), 0.0, 1.0);
                  maxSinNeg = max(maxSinNeg, sinH * fall);
                }
              }
            }
            occ += 0.5 * (maxSinPos + maxSinNeg);
          }

          float ao = clamp(1.0 - (occ / float(DIRS)) * 1.35 * distFade, 0.32, 1.0);
          float normZ = clamp(z0 / 120.0, 0.0, 1.0);
          gl_FragColor = vec4(ao, normZ, 0.0, 1.0);
        }
      `,
    });
    const gtaoScene = new THREE.Scene();
    const gtaoQuad = new THREE.Mesh(quadGeo, gtaoMat);
    gtaoQuad.frustumCulled = false;
    gtaoScene.add(gtaoQuad);

    const blurMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tGtao: { value: rawRt.texture },
        uTexel: { value: new THREE.Vector2(1 / 640, 1 / 360) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tGtao;
        uniform vec2 uTexel;
        void main() {
          vec2 c = texture2D(tGtao, vUv).rg;
          float aoSum = c.r * 0.28;
          float wSum = 0.28;
          vec2 offs[8];
          offs[0] = vec2(-1.0,  0.0);
          offs[1] = vec2( 1.0,  0.0);
          offs[2] = vec2( 0.0, -1.0);
          offs[3] = vec2( 0.0,  1.0);
          offs[4] = vec2(-1.5, -1.5);
          offs[5] = vec2( 1.5, -1.5);
          offs[6] = vec2(-1.5,  1.5);
          offs[7] = vec2( 1.5,  1.5);
          for (int i = 0; i < 8; i++) {
            vec2 s = texture2D(tGtao, vUv + offs[i] * uTexel).rg;
            float w = exp(-abs(s.g - c.g) * 65.0) * (i < 4 ? 0.12 : 0.06);
            aoSum += s.r * w;
            wSum += w;
          }
          gl_FragColor = vec4(aoSum / max(wSum, 0.001), c.g, 0.0, 1.0);
        }
      `,
    });
    const blurScene = new THREE.Scene();
    const blurQuad = new THREE.Mesh(quadGeo, blurMat);
    blurQuad.frustumCulled = false;
    blurScene.add(blurQuad);

    return {
      depthRt,
      rawRt,
      blurRt,
      syncSize() {
        const w = Math.max(1, Math.floor(renderer.domElement.width / 2));
        const h = Math.max(1, Math.floor(renderer.domElement.height / 2));
        if (depthRt.width !== w || depthRt.height !== h) {
          depthRt.setSize(w, h);
          rawRt.setSize(w, h);
          blurRt.setSize(w, h);
        }
        gtaoMat.uniforms.uTexel.value.set(1 / w, 1 / h);
        blurMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      },
      render(scene, camera, daySky, contactShadowDisc) {
        this.syncSize();
        // Hide sky, contact disc, and transparent meshes so prepass only writes opaque geometry depth.
        const hidden = [];
        if (daySky && daySky.visible) {
          daySky.visible = false;
          hidden.push(daySky);
        }
        if (contactShadowDisc && contactShadowDisc.visible) {
          contactShadowDisc.visible = false;
          hidden.push(contactShadowDisc);
        }
        scene.traverse(obj => {
          if (!obj.isMesh || !obj.visible || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          if (mats.some(m => m && m.transparent)) {
            obj.visible = false;
            hidden.push(obj);
          }
        });

        const prevOverride = scene.overrideMaterial;
        const prevShadowAuto = renderer.shadowMap.autoUpdate;
        scene.overrideMaterial = depthOnlyMat;
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(depthRt);
        renderer.clearDepth();
        renderer.render(scene, camera);
        scene.overrideMaterial = prevOverride;
        renderer.shadowMap.autoUpdate = prevShadowAuto;

        for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;

        gtaoMat.uniforms.uNear.value = camera.near || 0.1;
        gtaoMat.uniforms.uFar.value = camera.far || 1000.0;
        gtaoMat.uniforms.uTanHalfFov.value = Math.tan(((camera.fov || 50) * Math.PI) / 360);
        gtaoMat.uniforms.uAspect.value = camera.aspect || 16 / 9;

        renderer.setRenderTarget(rawRt);
        renderer.render(gtaoScene, orthoCam);
        renderer.setRenderTarget(blurRt);
        renderer.render(blurScene, orthoCam);
      },
      dispose() {
        depthRt.dispose();
        rawRt.dispose();
        blurRt.dispose();
        depthOnlyMat.dispose();
        gtaoMat.dispose();
        blurMat.dispose();
        quadGeo.dispose();
      },
    };
  }

  function createPostPipeline(THREE, renderer) {
    const gl = renderer.getContext();
    const maxSamples = typeof gl.getParameter === "function" ? (gl.getParameter(gl.MAX_SAMPLES) || 0) : 0;
    const samples = Math.min(4, maxSamples);

    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples,
    });

    const postScene = new THREE.Scene();
    const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const postMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        tDiffuse: { value: rt.texture },
        tGtao: { value: null },
        uGtaoStrength: { value: 0.0 },
        uDebugValue: { value: 0.0 },
        uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
        uBloomStrength: { value: 0.22 },
        uBloomThreshold: { value: 0.92 },
        uVignette: { value: 0.14 },
        uVibrance: { value: 0.10 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform sampler2D tGtao;
        uniform float uGtaoStrength;
        uniform float uDebugValue;
        uniform vec2 uTexel;
        uniform float uBloomStrength;
        uniform float uBloomThreshold;
        uniform float uVignette;
        uniform float uVibrance;

        vec3 extractBright(vec3 c) {
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float soft = max(lum - uBloomThreshold, 0.0);
          return c * (soft / (lum + 0.001));
        }

        void main() {
          vec3 col = texture2D(tDiffuse, vUv).rgb;

          if (uGtaoStrength > 0.001) {
            float gtao = texture2D(tGtao, vUv).r;
            float lum0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
            // Keep bright sunlit highlights crisp while grounding shadows & crevices
            float aoWeight = uGtaoStrength * mix(1.0, 0.42, smoothstep(0.65, 1.50, lum0));
            col *= mix(1.0, gtao, aoWeight);
          }

          if (uBloomStrength > 0.001) {
            vec2 t1 = uTexel * 2.25;
            vec2 t2 = uTexel * 5.0;
            vec3 bloom = extractBright(col) * 0.20;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2( t1.x,  0.0)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-t1.x,  0.0)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0,  t1.y)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2( 0.0, -t1.y)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2( t2.x,  t2.y)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-t2.x,  t2.y)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2( t2.x, -t2.y)).rgb) * 0.10;
            bloom += extractBright(texture2D(tDiffuse, vUv + vec2(-t2.x, -t2.y)).rgb) * 0.10;
            col += bloom * uBloomStrength;
          }

          if (uVibrance > 0.001) {
            float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = max(mix(vec3(lum), col, 1.0 + uVibrance), vec3(0.0));
          }

          vec2 d = (vUv - 0.5) * vec2(1.15, 1.0);
          float vig = 1.0 - dot(d, d) * uVignette;
          col *= clamp(vig, 0.82, 1.0);

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          if (uDebugValue > 0.5) {
            float v = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            gl_FragColor.rgb = vec3(v);
          }
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);
    quad.frustumCulled = false;
    postScene.add(quad);

    return {
      rt,
      postScene,
      postCam,
      postMat,
      samples,
      syncSize() {
        const w = Math.max(1, renderer.domElement.width);
        const h = Math.max(1, renderer.domElement.height);
        if (rt.width !== w || rt.height !== h) {
          rt.setSize(w, h);
        }
        postMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      },
      dispose() {
        rt.dispose();
        postMat.dispose();
        quad.geometry.dispose();
      },
    };
  }

  const SURFACE_NOISE_GLSL = `
    float ldHash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float ldValueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = ldHash21(i);
      float b = ldHash21(i + vec2(1.0, 0.0));
      float c = ldHash21(i + vec2(0.0, 1.0));
      float d = ldHash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
  `;

  const TANGENT_FRAME_GLSL = `
    mat3 ldTangentFrame(vec3 eye_pos, vec3 surf_norm, vec2 uv) {
      vec3 q0 = dFdx(eye_pos.xyz);
      vec3 q1 = dFdy(eye_pos.xyz);
      vec2 st0 = dFdx(uv.st);
      vec2 st1 = dFdy(uv.st);
      vec3 N = surf_norm;
      vec3 q1perp = cross(q1, N);
      vec3 q0perp = cross(N, q0);
      vec3 T = q1perp * st0.x + q0perp * st1.x;
      vec3 B = q1perp * st0.y + q0perp * st1.y;
      float det = max(dot(T, T), dot(B, B));
      float scale = (det == 0.0) ? 0.0 : inversesqrt(det);
      return mat3(T * scale, B * scale, N);
    }
  `;

  const HEIGHT_FOG_GLSL = `
    #ifdef USE_FOG
      if (uLdHeightFog > 0.5) {
        vec3 ldRay = vLdWorldPos - cameraPosition;
        float ldDist = length(ldRay);
        vec3 ldRayDir = ldRay / max(ldDist, 0.0001);
        float ldHeightFalloff = 0.032;
        float ldBaseHeight = 2.0;
        float ldCamH = max(cameraPosition.y - ldBaseHeight, 0.0);
        float ldEndH = max(vLdWorldPos.y - ldBaseHeight, 0.0);
        float ldDH = ldEndH - ldCamH;
        float ldDensityAtCam = fogDensity * exp(-ldCamH * ldHeightFalloff);
        float ldEffDist = max(ldDist - 42.0, 0.0);
        float ldOpticalDepth = ldDensityAtCam * ldEffDist * (abs(ldDH) > 0.01
          ? (1.0 - exp(-ldDH * ldHeightFalloff)) / (ldDH * ldHeightFalloff)
          : 1.0);
        float ldFogAmt = clamp(1.0 - exp(-ldOpticalDepth * 0.72), 0.0, 0.62);
        float ldSunAlign = max(dot(ldRayDir, uLdSunDir), 0.0);
        float ldInScatter = pow(ldSunAlign, 6.0) * 0.40;
        vec3 ldFogCol = mix(fogColor, uLdSunColor * 1.08, ldInScatter);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, ldFogCol, ldFogAmt);
      } else {
        #include <fog_fragment>
      }
    #endif
  `;

  const ANALYTIC_AO_GLSL = `
    #include <aomap_fragment>
    if (uLdAnalyticAo > 0.5) {
      vec3 ldWorldN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      float ldEaveAo = mix(0.58, 1.0, smoothstep(-0.65, 0.18, ldWorldN.y));
      float ldFloorMod = fract(max(vLdWorldPos.y, 0.0) / 3.9);
      float ldContactAo = mix(0.84, 1.0, smoothstep(0.0, 0.14, ldFloorMod));
      float ldSunSide = clamp(dot(ldWorldN, uLdSunDir) * 0.5 + 0.5, 0.0, 1.0);
      float ldBounceAo = mix(0.74, 1.0, ldSunSide);
      float ldAnalytic = ldEaveAo * mix(1.0, ldContactAo, 0.55) * ldBounceAo;
      reflectedLight.indirectDiffuse *= ldAnalytic;
      reflectedLight.indirectSpecular *= mix(1.0, ldAnalytic, 0.65);
    }
  `;

  const DEBUG_PASS_GLSL = `
    #include <dithering_fragment>
    if (uLdDebugMode > 0.5) {
      if (uLdDebugMode < 1.5) {
        gl_FragColor = vec4(pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2)), diffuseColor.a);
      } else if (uLdDebugMode < 2.5) {
        gl_FragColor = vec4(normalize(normal) * 0.5 + 0.5, 1.0);
      } else {
        gl_FragColor = vec4(vec3(roughnessFactor), 1.0);
      }
    }
  `;

  function ensureWorldPosVarying(shader) {
    if (!shader.vertexShader.includes("varying vec3 vLdWorldPos;")) {
      shader.vertexShader =
        "varying vec3 vLdWorldPos;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          vec4 ldWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            ldWp = instanceMatrix * ldWp;
          #endif
          vLdWorldPos = (modelMatrix * ldWp).xyz;`
        );
    }
    if (!shader.fragmentShader.includes("varying vec3 vLdWorldPos;")) {
      shader.fragmentShader = "varying vec3 vLdWorldPos;\n" + shader.fragmentShader;
    }
  }

  function injectSurfaceDetail(mat, sharedUniforms, opts) {
    if (!mat || !mat.isMeshStandardMaterial) return false;
    mat.userData = mat.userData || {};
    if (mat.userData.__lookDevSurface) return false;
    mat.userData.__lookDevSurface = true;

    const batchType = opts.batchType || null; // "tiles" | "paint" | null
    const normalTiles = opts.normalTiles || null;
    const armTiles = opts.armTiles || null;
    const uvScales = opts.uvScales || null;
    const isFoliage = Boolean(opts.foliage);
    const isGlass = Boolean(opts.glass);
    const cacheTag =
      batchType === "tiles" && normalTiles
        ? armTiles
          ? "-ldtileNA3"
          : "-ldtileN2"
        : batchType === "paint"
          ? "-ldpaint2"
          : isFoliage
            ? "-ldfol2"
            : isGlass
              ? "-ldgls2"
              : "-ldstd2";

    const prevCompile = mat.onBeforeCompile;
    const prevKey = typeof mat.customProgramCacheKey === "function" ? mat.customProgramCacheKey.bind(mat) : () => "";
    mat.customProgramCacheKey = () => prevKey() + cacheTag;
    mat.onBeforeCompile = (shader, r) => {
      if (typeof prevCompile === "function") prevCompile.call(mat, shader, r);
      ensureWorldPosVarying(shader);
      shader.uniforms.uLdDetailStrength = sharedUniforms.uDetailStrength;
      shader.uniforms.uLdAnalyticAo = sharedUniforms.uAnalyticAo;
      shader.uniforms.uLdHeightFog = sharedUniforms.uHeightFog;
      shader.uniforms.uLdDebugMode = sharedUniforms.uDebugMode;
      shader.uniforms.uLdSunDir = sharedUniforms.uSunDir;
      shader.uniforms.uLdSunColor = sharedUniforms.uSunColor;

      let header =
        "uniform float uLdDetailStrength;\n" +
        "uniform float uLdAnalyticAo;\n" +
        "uniform float uLdHeightFog;\n" +
        "uniform float uLdDebugMode;\n" +
        "uniform vec3 uLdSunDir;\n" +
        "uniform vec3 uLdSunColor;\n" +
        SURFACE_NOISE_GLSL;

      if (batchType === "tiles" && normalTiles) {
        shader.uniforms.normalTiles = { value: normalTiles };
        shader.uniforms.uLdNormalScale = { value: 1.40 };
        header +=
          "uniform highp sampler2DArray normalTiles;\nuniform float uLdNormalScale;\n" +
          TANGENT_FRAME_GLSL;
        if (armTiles) {
          shader.uniforms.armTiles = { value: armTiles };
          header += "uniform highp sampler2DArray armTiles;\n";
        }
        if (uvScales) {
          shader.uniforms.uLdUvScales = { value: uvScales };
          header += "uniform float uLdUvScales[64];\n";
        }
      }

      // Apply calibrated per-layer UV scale to tiles7 diffuse sampling
      if (batchType === "tiles" && uvScales) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "diffuseColor*=texture(tiles,vec3(texUV,props.x));",
          `int ldLayerIdx = clamp(int(props.x + 0.5), 0, 63);
          vec2 ldScaledUV = texUV * uLdUvScales[ldLayerIdx];
          diffuseColor *= texture(tiles, vec3(ldScaledUV, props.x));`
        );
      }

      let body = "";
      if (batchType === "tiles" && normalTiles) {
        const uvExpr = uvScales ? "ldScaledUV" : "texUV";
        const armBlock = armTiles
          ? `
            vec4 ldArm = texture(armTiles, vec3(${uvExpr}, props.x));
            float ldHasArm = ldArm.a;
            diffuseColor.rgb *= mix(1.0, ldArm.r, 0.72 * ldHasArm * uLdDetailStrength);
            float ldMacroRough = ldMacro * 0.08 * uLdDetailStrength;
            roughnessFactor = clamp(mix(props.y, ldArm.g, 0.78 * ldHasArm) + ldMacroRough, 0.08, 0.98);
            metalnessFactor = clamp(max(metalnessFactor, ldArm.b * 0.85 * ldHasArm), 0.0, 0.96);
          `
          : `
            roughnessFactor = clamp(roughnessFactor + ldMacro * 0.08 * uLdDetailStrength, 0.08, 0.98);
          `;
        body = `
          #include <normal_fragment_maps>
          {
            // Distance & grazing-angle normal fade to eliminate distant moire shimmer
            float ldViewDist = length(vViewPosition);
            float ldDistFade = smoothstep(95.0, 18.0, ldViewDist);
            float ldNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
            float ldNormalFade = ldDistFade * mix(0.35, 1.0, smoothstep(0.08, 0.35, ldNdotV));

            vec3 ldRawN = texture(normalTiles, vec3(${uvExpr}, props.x)).xyz * 2.0 - 1.0;
            vec3 ldMapN = vec3(ldRawN.xy * (uLdNormalScale * uLdDetailStrength * ldNormalFade), max(ldRawN.z, 0.05));
            mat3 ldTbn = ldTangentFrame(-vViewPosition, normal, ${uvExpr});
            #if defined(DOUBLE_SIDED) && !defined(FLAT_SHADED)
              ldTbn[0] *= faceDirection;
              ldTbn[1] *= faceDirection;
            #endif
            normal = normalize(ldTbn * ldMapN);

            float ldN1 = ldValueNoise(vLdWorldPos.xz * 0.14 + vLdWorldPos.xy * 0.11);
            float ldN2 = ldValueNoise(vLdWorldPos.xz * 0.37 - vLdWorldPos.zy * 0.29);
            float ldMacro = (ldN1 * 0.65 + ldN2 * 0.35) * 2.0 - 1.0;
            vec3 ldWarmShift = mix(vec3(0.988, 0.996, 1.012), vec3(1.012, 1.000, 0.988), ldMacro * 0.5 + 0.5);
            diffuseColor.rgb *= (1.0 + ldMacro * 0.04 * uLdDetailStrength) * mix(vec3(1.0), ldWarmShift, uLdDetailStrength);
            ${armBlock}
          }
        `;
      } else if (batchType === "paint") {
        body = `
          #include <normal_fragment_maps>
          {
            float ldN1 = ldValueNoise(vLdWorldPos.xz * 0.14 + vLdWorldPos.xy * 0.11);
            float ldN2 = ldValueNoise(vLdWorldPos.xz * 0.37 - vLdWorldPos.zy * 0.29);
            float ldMacro = (ldN1 * 0.65 + ldN2 * 0.35) * 2.0 - 1.0;
            vec3 ldWarmShift = mix(vec3(0.985, 0.995, 1.015), vec3(1.015, 1.000, 0.984), ldMacro * 0.5 + 0.5);
            diffuseColor.rgb *= (1.0 + ldMacro * 0.055 * uLdDetailStrength) * mix(vec3(1.0), ldWarmShift, uLdDetailStrength);

            bool ldIsGlass = (roughnessFactor < 0.14 && metalnessFactor > 0.10 && metalnessFactor < 0.35);
            bool ldIsHedge = (!ldIsGlass && metalnessFactor < 0.05 && roughnessFactor > 0.60 &&
              diffuseColor.g > diffuseColor.r * 1.12 && diffuseColor.g > diffuseColor.b * 1.12);

            if (ldIsGlass) {
              float ldNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
              float ldFres = pow(1.0 - ldNdotV, 3.0);
              diffuseColor.rgb *= mix(0.62, 0.95, ldFres);
              roughnessFactor = clamp(0.05 + ldN2 * 0.03, 0.04, 0.12);
            } else if (ldIsHedge) {
              float ldDistFade = smoothstep(95.0, 18.0, length(vViewPosition));
              vec3 ldHp = vLdWorldPos * 3.8;
              float ldH0 = ldValueNoise(ldHp.xz + ldHp.y * 0.73);
              float ldHx = ldValueNoise(ldHp.xz + vec2(0.18, 0.0) + ldHp.y * 0.73) - ldH0;
              float ldHy = ldValueNoise(ldHp.xz + vec2(0.0, 0.18) + ldHp.y * 0.73) - ldH0;
              float ldHz = ldValueNoise(ldHp.xy + vec2(0.11, 0.18)) - ldValueNoise(ldHp.xy);
              vec3 ldPerturbV = (viewMatrix * vec4(vec3(ldHx, ldHz * 0.65, ldHy) * (1.45 * uLdDetailStrength * ldDistFade), 0.0)).xyz;
              normal = normalize(normal + ldPerturbV);
              float ldRootAo = mix(0.76, 1.06, clamp(smoothstep(0.0, 1.6, vLdWorldPos.y) * 0.65 + ldH0 * 0.45, 0.0, 1.0));
              diffuseColor.rgb *= ldRootAo;
              roughnessFactor = clamp(roughnessFactor + (ldH0 - 0.5) * 0.18, 0.52, 0.92);
            } else if (metalnessFactor > 0.45) {
              roughnessFactor = clamp(roughnessFactor + ldMacro * 0.14 * uLdDetailStrength + (ldN2 - 0.5) * 0.12, 0.10, 0.85);
            } else {
              roughnessFactor = clamp(roughnessFactor + ldMacro * 0.13 * uLdDetailStrength, 0.08, 0.96);
            }
          }
        `;
      } else {
        const foliageExtra = isFoliage
          ? `
            float ldDistFade = smoothstep(95.0, 18.0, length(vViewPosition));
            vec3 ldHp = vLdWorldPos * 3.6;
            float ldH0 = ldValueNoise(ldHp.xz + ldHp.y * 0.71);
            float ldHx = ldValueNoise(ldHp.xz + vec2(0.18, 0.0) + ldHp.y * 0.71) - ldH0;
            float ldHy = ldValueNoise(ldHp.xz + vec2(0.0, 0.18) + ldHp.y * 0.71) - ldH0;
            vec3 ldPerturbV = (viewMatrix * vec4(vec3(ldHx, 0.0, ldHy) * (1.25 * uLdDetailStrength * ldDistFade), 0.0)).xyz;
            normal = normalize(normal + ldPerturbV);
            diffuseColor.rgb *= mix(0.80, 1.05, clamp(smoothstep(0.0, 1.8, vLdWorldPos.y) * 0.6 + ldH0 * 0.45, 0.0, 1.0));
          `
          : "";
        const glassExtra = isGlass
          ? `
            float ldNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
            float ldFres = pow(1.0 - ldNdotV, 3.0);
            diffuseColor.rgb *= mix(0.66, 0.98, ldFres);
          `
          : "";
        body = `
          #include <normal_fragment_maps>
          {
            float ldN1 = ldValueNoise(vLdWorldPos.xz * 0.14 + vLdWorldPos.xy * 0.11);
            float ldN2 = ldValueNoise(vLdWorldPos.xz * 0.37 - vLdWorldPos.zy * 0.29);
            float ldMacro = (ldN1 * 0.65 + ldN2 * 0.35) * 2.0 - 1.0;
            diffuseColor.rgb *= (1.0 + ldMacro * 0.05 * uLdDetailStrength);
            roughnessFactor = clamp(roughnessFactor + ldMacro * 0.12 * uLdDetailStrength, 0.05, 0.96);
            ${foliageExtra}
            ${glassExtra}
          }
        `;
      }

      shader.fragmentShader =
        header +
        shader.fragmentShader
          .replace("#include <normal_fragment_maps>", body)
          .replace("#include <aomap_fragment>", ANALYTIC_AO_GLSL)
          .replace("#include <fog_fragment>", HEIGHT_FOG_GLSL)
          .replace("#include <dithering_fragment>", DEBUG_PASS_GLSL);
    };
    mat.needsUpdate = true;
    return true;
  }

  function injectFoliageSSS(mat, sharedUniforms) {
    if (!mat || !mat.isMeshStandardMaterial) return false;
    mat.userData = mat.userData || {};
    if (mat.userData.__lookDevSss) return false;
    mat.userData.__lookDevSss = true;

    const prevCompile = mat.onBeforeCompile;
    const prevKey = typeof mat.customProgramCacheKey === "function" ? mat.customProgramCacheKey.bind(mat) : () => "";
    mat.customProgramCacheKey = () => prevKey() + "-ldsss1";
    mat.onBeforeCompile = (shader, r) => {
      if (typeof prevCompile === "function") prevCompile.call(mat, shader, r);
      ensureWorldPosVarying(shader);
      shader.uniforms.uLdSunDir = sharedUniforms.uSunDir;
      shader.uniforms.uLdSunColor = sharedUniforms.uSunColor;
      shader.uniforms.uLdSssStrength = sharedUniforms.uSssStrength;

      const sssHeader =
        (shader.fragmentShader.includes("uniform vec3 uLdSunDir;") ? "" : "uniform vec3 uLdSunDir;\n") +
        (shader.fragmentShader.includes("uniform vec3 uLdSunColor;") ? "" : "uniform vec3 uLdSunColor;\n") +
        "uniform float uLdSssStrength;\n";

      shader.fragmentShader =
        sssHeader +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `if (uLdSssStrength > 0.001) {
            vec3 ldView = normalize(cameraPosition - vLdWorldPos);
            float ldBack = pow(clamp(dot(ldView, -uLdSunDir), 0.0, 1.0), 3.0);
            float ldWrap = 0.25 + 0.75 * ldBack;
            outgoingLight += diffuseColor.rgb * uLdSunColor * (ldWrap * uLdSssStrength * 0.55);
          }
          #include <opaque_fragment>`
        );
    };
    mat.needsUpdate = true;
    return true;
  }

  function injectAvatarRim(mat, sharedUniforms, stylizedAvatar = false) {
    if (!mat || !mat.isMeshStandardMaterial) return;
    mat.userData = mat.userData || {};
    if (mat.userData.__lookDevAvatarRim) return;
    mat.userData.__lookDevAvatarRim = true;

    const prevCompile = mat.onBeforeCompile;
    const prevKey = typeof mat.customProgramCacheKey === "function" ? mat.customProgramCacheKey.bind(mat) : () => "";
    mat.customProgramCacheKey = () => prevKey() + (stylizedAvatar ? "-ldrim2" : "-ldrim1");
    mat.onBeforeCompile = (shader, r) => {
      if (typeof prevCompile === "function") prevCompile.call(mat, shader, r);
      shader.uniforms.uLdSunDir = sharedUniforms.uSunDir;
      shader.uniforms.uLdSunColor = sharedUniforms.uSunColor;
      shader.uniforms.uLdRimStrength = sharedUniforms.uRimStrength;
      shader.uniforms.uLdDebugMode = sharedUniforms.uDebugMode;

      const header =
        (shader.fragmentShader.includes("uniform vec3 uLdSunDir;") ? "" : "uniform vec3 uLdSunDir;\n") +
        (shader.fragmentShader.includes("uniform vec3 uLdSunColor;") ? "" : "uniform vec3 uLdSunColor;\n") +
        "uniform float uLdRimStrength;\n" +
        (shader.fragmentShader.includes("uniform float uLdDebugMode;") ? "" : "uniform float uLdDebugMode;\n");

      const wrapBlock = stylizedAvatar
        ? `
          // Overwatch velvety warm-key / cool-fill wrap on hero avatar
          vec3 ldAwN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          float ldWrapKey = clamp((dot(ldAwN, uLdSunDir) + 0.45) / 1.45, 0.0, 1.0);
          vec3 ldHeroTint = mix(vec3(0.78, 0.88, 1.05), vec3(1.06, 1.01, 0.94), ldWrapKey);
          outgoingLight += diffuseColor.rgb * ldHeroTint * 0.14;
        `
        : "";

      shader.fragmentShader =
        header +
        shader.fragmentShader
          .replace(
            "#include <opaque_fragment>",
            `if (uLdRimStrength > 0.001) {
              float ldFres = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.4);
              outgoingLight += mix(diffuseColor.rgb, uLdSunColor, 0.58) * (ldFres * uLdRimStrength);
              ${wrapBlock}
            }
            #include <opaque_fragment>`
          )
          .replace("#include <dithering_fragment>", DEBUG_PASS_GLSL);
    };
    mat.needsUpdate = true;
  }

  function createFrameTimer(renderer) {
    const gl = renderer.getContext();
    const ext = gl && typeof gl.getExtension === "function"
      ? gl.getExtension("EXT_disjoint_timer_query_webgl2")
      : null;
    const gpuSamples = [];
    const cpuSamples = [];
    const pending = [];
    const MAX_SAMPLES = 60;
    let activeQuery = null;

    function pushSample(arr, v) {
      arr.push(v);
      if (arr.length > MAX_SAMPLES) arr.shift();
    }

    function stats(arr) {
      if (!arr.length) return { avg: null, p95: null };
      const sum = arr.reduce((a, b) => a + b, 0);
      const sorted = arr.slice().sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      return { avg: +(sum / arr.length).toFixed(3), p95: +p95.toFixed(3) };
    }

    const metrics = {
      gpuTimerSupported: Boolean(ext),
      gpuMsAvg: null,
      gpuMsP95: null,
      cpuRenderMsAvg: null,
      cpuRenderMsP95: null,
      drawCalls: 0,
      triangles: 0,
      samples: 0,
    };
    window.__campusLookDevMetrics = metrics;

    return {
      metrics,
      poll() {
        if (!ext || !pending.length) return;
        const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
        while (pending.length) {
          const q = pending[0];
          const avail = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
          if (!avail) break;
          pending.shift();
          if (!disjoint) {
            const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
            if (typeof ns === "number" && ns >= 0) {
              pushSample(gpuSamples, ns / 1e6);
            }
          }
          gl.deleteQuery(q);
        }
      },
      begin() {
        this.poll();
        if (ext && !activeQuery && pending.length < 6) {
          const q = gl.createQuery();
          if (q) {
            gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
            activeQuery = q;
          }
        }
        return performance.now();
      },
      end(t0, drawCalls, triangles) {
        if (ext && activeQuery) {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          pending.push(activeQuery);
          activeQuery = null;
        }
        pushSample(cpuSamples, performance.now() - t0);
        const gs = stats(gpuSamples);
        const cs = stats(cpuSamples);
        metrics.gpuMsAvg = gs.avg;
        metrics.gpuMsP95 = gs.p95;
        metrics.cpuRenderMsAvg = cs.avg;
        metrics.cpuRenderMsP95 = cs.p95;
        metrics.drawCalls = drawCalls ?? (renderer.info?.render?.calls ?? 0);
        metrics.triangles = triangles ?? (renderer.info?.render?.triangles ?? 0);
        metrics.samples = cpuSamples.length;
      },
      dispose() {
        if (ext && activeQuery) {
          try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch {}
          gl.deleteQuery(activeQuery);
          activeQuery = null;
        }
        while (pending.length) gl.deleteQuery(pending.pop());
      },
    };
  }

  window.__initCampusLookDev = function initCampusLookDev(ctx) {
    const { renderer, scene, daySky, sun, hemi, mist, shades, floor, plants, THREE } = ctx;

    // 1. Filmic AgX Tone Mapping
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = TIME_PRESETS.day.exposure;

    // 2. Procedural HDRI IBL (day & night cached)
    const sunDir = sun.position.clone().normalize();
    const envDay = buildProceduralEnvMap(THREE, sunDir, false);
    const envNight = buildProceduralEnvMap(THREE, sunDir, true);
    scene.environment = envDay;

    // 3. Atmospheric Scattering Sky
    const atmoSkyMat = createAtmosphericSkyMaterial(THREE, sunDir);
    daySky.material = atmoSkyMat;

    // 4. Shared shader uniforms
    const debugModeNum =
      EXP_FLAGS.debugPass === "albedo"
        ? 1.0
        : EXP_FLAGS.debugPass === "normal"
          ? 2.0
          : EXP_FLAGS.debugPass === "roughness"
            ? 3.0
            : 0.0;

    const sharedUniforms = {
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color(TIME_PRESETS.day.sunColor) },
      uSssStrength: { value: TIME_PRESETS.day.sssStrength },
      uRimStrength: { value: EXP_FLAGS.expStyle === "stylized" ? 0.30 : 0.22 },
      uDetailStrength: { value: 1.0 },
      uAnalyticAo: { value: EXP_FLAGS.expOcclusion === "analytic" ? 1.0 : 0.0 },
      uHeightFog: { value: EXP_FLAGS.expFog === "height" ? 1.0 : 0.0 },
      uDebugMode: { value: debugModeNum },
    };

    // 5. Upgrade all scene, shade, and plant materials + surface detail + foliage SSS
    const managedMaterials = new Set();
    let sssCount = 0;
    let surfaceDetailCount = 0;
    let unmergedNormalCount = 0;

    function detectBatchType(mat) {
      if (mat.userData?.__lookDevBatchType) return mat.userData.__lookDevBatchType;
      if (typeof mat.customProgramCacheKey === "function") {
        const key = String(mat.customProgramCacheKey() || "");
        if (key.startsWith("tiles7")) return "tiles";
        if (key.startsWith("paint7")) return "paint";
      }
      return null;
    }

    function registerMaterial(mat, forceSss = false) {
      if (!mat || !mat.isMeshStandardMaterial) return;
      if (!managedMaterials.has(mat)) {
        managedMaterials.add(mat);
        const rule = applyRuleToMaterial(mat);
        if (!rule) {
          mat.userData = mat.userData || {};
          if (mat.userData.__lookDevBaseEnv == null) {
            mat.userData.__lookDevBaseEnv = mat.envMapIntensity || 1.0;
          }
        }
        if (mat.normalMap) unmergedNormalCount++;
        const batchType = detectBatchType(mat);
        if (!batchType && mat.roughnessMap && mat.userData?.__lookDevPack) {
          mat.roughness = 1.0;
        }
        const normalTiles = mat.userData?.__lookDevNormalTiles || null;
        const armTiles = mat.userData?.__lookDevArmTiles || null;
        const uvScales = mat.userData?.__lookDevUvScales || null;
        if (!mat.transparent || batchType) {
          if (
            injectSurfaceDetail(mat, sharedUniforms, {
              batchType,
              normalTiles,
              armTiles,
              uvScales,
              foliage: Boolean(rule?.foliage || forceSss),
              glass: Boolean(rule?.glass),
            })
          ) {
            surfaceDetailCount++;
          }
        }
        if (rule?.sss && injectFoliageSSS(mat, sharedUniforms)) sssCount++;
      }
      if (forceSss && injectFoliageSSS(mat, sharedUniforms)) sssCount++;
    }

    scene.traverse(obj => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) registerMaterial(m);
    });

    if (Array.isArray(shades)) {
      for (const entry of shades) {
        if (!Array.isArray(entry)) continue;
        const paintMat = entry[1];
        if (paintMat && paintMat.isMeshStandardMaterial) {
          paintMat.userData = paintMat.userData || {};
          paintMat.userData.__lookDevBaseEnv = 0.88;
          paintMat.envMapIntensity = 0.88;
          registerMaterial(paintMat);
        }
      }
    }

    if (plants && typeof plants.values === "function") {
      for (const p of plants.values()) {
        const isFoliageGroup = !p.bed && !p.meal && !p.water && !p.fit;
        for (const group of [p.near, p.far]) {
          const list = Array.isArray(group?.instances) ? group.instances : group ? [group] : [];
          for (const inst of list) {
            if (!inst || !inst.material) continue;
            const mats = Array.isArray(inst.material) ? inst.material : [inst.material];
            for (const m of mats) {
              const isLeaf = isFoliageGroup && !/Trunk|Bole|Bark|Pot|Soil/i.test(m?.name || "");
              registerMaterial(m, isLeaf);
            }
          }
        }
      }
    }

    // 6. Near-Player Dynamic Shadow Cascade
    renderer.shadowMap.autoUpdate = true;
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;

    const nearSun = new THREE.DirectionalLight(TIME_PRESETS.day.sunColor, 1.65);
    nearSun.name = "LookDevNearSun";
    nearSun.castShadow = true;
    nearSun.visible = false;
    nearSun.shadow.autoUpdate = false;
    nearSun.shadow.mapSize.set(2048, 2048);
    nearSun.shadow.bias = -0.00028;
    nearSun.shadow.normalBias = 0.032;
    Object.assign(nearSun.shadow.camera, {
      left: -20,
      right: 20,
      top: 20,
      bottom: -20,
      near: 1,
      far: 150,
    });
    nearSun.shadow.camera.updateProjectionMatrix();
    scene.add(nearSun);
    scene.add(nearSun.target);

    const upRef = new THREE.Vector3(0, 1, 0);
    const lightRight = new THREE.Vector3().crossVectors(upRef, sunDir).normalize();
    const lightUp = new THREE.Vector3().crossVectors(sunDir, lightRight).normalize();
    const tmpTarget = new THREE.Vector3();

    // 7. Lightweight contact shadow disc for Tier 2/3
    const contactMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      uniforms: { uOpacity: { value: 0.42 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity;
        void main() {
          float d = length((vUv - 0.5) * 2.0);
          float a = smoothstep(1.0, 0.15, d) * uOpacity;
          gl_FragColor = vec4(0.04, 0.07, 0.11, a);
        }
      `,
    });
    const contactShadowDisc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24), contactMat);
    contactShadowDisc.rotation.x = -Math.PI / 2;
    contactShadowDisc.visible = false;
    contactShadowDisc.renderOrder = 5;
    scene.add(contactShadowDisc);

    // 8. Dev-only Calibration Spheres (?calibBalls=1)
    let calibGreySphere = null;
    let calibChromeSphere = null;
    const camFwd = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    if (EXP_FLAGS.calibBalls && THREE.SphereGeometry && THREE.MeshStandardMaterial) {
      const ballGeo = new THREE.SphereGeometry(0.30, 32, 24); // 0.60m diameter calibration spheres
      const greyMat = new THREE.MeshStandardMaterial({
        color: 0x767676, // 18% linear middle grey
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.85,
      });
      greyMat.userData = { __lookDevBaseEnv: 0.85 };
      managedMaterials.add(greyMat);
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.04,
        metalness: 1.0,
        envMapIntensity: 1.0,
      });
      chromeMat.userData = { __lookDevBaseEnv: 1.0 };
      managedMaterials.add(chromeMat);

      calibGreySphere = new THREE.Mesh(ballGeo, greyMat);
      calibGreySphere.name = "LookDevCalibGrey";
      calibGreySphere.castShadow = true;
      calibGreySphere.receiveShadow = true;

      calibChromeSphere = new THREE.Mesh(ballGeo, chromeMat);
      calibChromeSphere.name = "LookDevCalibChrome";
      calibChromeSphere.castShadow = true;
      calibChromeSphere.receiveShadow = true;

      scene.add(calibGreySphere, calibChromeSphere);
    }

    // 9. Tier 0 WebGL2 MSAA HDR Post-Processing + Optional GTAO
    const post = createPostPipeline(THREE, renderer);
    const gtao =
      EXP_FLAGS.expOcclusion === "gtao" && THREE.DepthTexture
        ? createGtaoPipeline(THREE, renderer)
        : null;
    if (gtao) {
      post.postMat.uniforms.tGtao.value = gtao.blurRt.texture;
    }

    // 10. Real GPU / CPU Frame Timer
    const timer = createFrameTimer(renderer);

    // Track upgraded actor/weapon meshes cleanly
    const upgradedActorMeshes = new WeakSet();
    const stylizedAvatar = EXP_FLAGS.expStyle === "stylized";
    function upgradeActorTree(root) {
      if (!root) return;
      root.traverse(obj => {
        if (!obj.isMesh || upgradedActorMeshes.has(obj)) return;
        upgradedActorMeshes.add(obj);
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !m.isMeshStandardMaterial) continue;
          const rule = matchMaterialRule(m.name || obj.name);
          if (rule) {
            applyRuleToMaterial(m);
            managedMaterials.add(m);
          } else {
            const c = m.color;
            const lum = c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 0.5;
            const isEye = stylizedAvatar && (/eye|pupil/i.test(m.name || obj.name || "") || lum < 0.06);
            if (isEye) {
              m.roughness = 0.08;
              m.metalness = 0.05;
              m.userData = m.userData || {};
              m.userData.__lookDevBaseEnv = 1.65;
              m.envMapIntensity = 1.65;
              managedMaterials.add(m);
            } else {
              m.roughness = Math.min(m.roughness ?? 0.7, stylizedAvatar ? 0.52 : 0.56);
              m.metalness = Math.max(m.metalness ?? 0.0, 0.02);
              m.userData = m.userData || {};
              m.userData.__lookDevBaseEnv = stylizedAvatar ? 0.88 : 0.95;
              m.envMapIntensity = m.userData.__lookDevBaseEnv;
              managedMaterials.add(m);
              injectAvatarRim(m, sharedUniforms, stylizedAvatar);
            }
          }
        }
      });
    }

    let currentMode = null;
    let currentTierKey = 0;
    let currentNearShadowSize = 2048;
    let usePostThisFrame = false;
    let useGtaoThisFrame = false;

    const status = {
      active: true,
      mode: "day",
      tier: 0,
      tierLabel: "high",
      toneMapping: "AgX",
      exposure: TIME_PRESETS.day.exposure,
      ibl: true,
      atmoSky: true,
      nearShadow: false,
      nearShadowSize: 2048,
      postActive: false,
      gtaoActive: false,
      msaaSamples: post.samples,
      managedMaterials: managedMaterials.size,
      sssMaterials: sssCount,
      surfaceDetailMaterials: surfaceDetailCount,
      pbrPacksLoaded: pbrPacks.size,
      pbrMaterialsUpgraded,
      normalArrayLayers: builtNormalLayers,
      armArrayLayers: builtArmLayers,
      normalArrayTotalLayers: builtNormalTotalLayers,
      uvScaleLayers: builtUvScaleCount,
      unmergedNormalMaps: unmergedNormalCount,
      experiments: { ...EXP_FLAGS },
    };
    window.__campusLookDevStatus = status;

    function applyMode(mode, night, siege, section) {
      const preset = TIME_PRESETS[mode];
      const modeChanged = mode !== currentMode;
      currentMode = mode;

      const rawDebug = debugModeNum > 0.5;
      renderer.toneMapping = rawDebug ? (THREE.NoToneMapping ?? 0) : THREE.AgXToneMapping;
      renderer.toneMappingExposure = rawDebug ? 1.0 : preset.exposure;
      renderer.setClearColor(preset.clearColor);

      sun.color.setHex(preset.sunColor);
      hemi.color.setHex(preset.hemiSky);
      hemi.groundColor.setHex(preset.hemiGround);
      hemi.intensity = preset.hemiIntensity;

      if (floor?.material?.color) {
        floor.material.color.setHex(preset.floorColor);
      }

      if (mist) {
        mist.color.setHex(preset.fogColor);
        if (preset.fogDensity !== null && !siege) {
          mist.density = preset.fogDensity;
        }
      }

      if (modeChanged) {
        scene.environment = night ? envNight : envDay;
        for (const m of managedMaterials) {
          const base = m.userData?.__lookDevBaseEnv ?? 1.0;
          m.envMapIntensity = base * preset.envIntensity;
        }
      }

      if (!night && preset.sky) {
        if (daySky.material !== atmoSkyMat) daySky.material = atmoSkyMat;
        atmoSkyMat.uniforms.uZenith.value.set(...preset.sky.zenith);
        atmoSkyMat.uniforms.uHorizon.value.set(...preset.sky.horizon);
        atmoSkyMat.uniforms.uGround.value.set(...preset.sky.ground);
        atmoSkyMat.uniforms.uSunColor.value.set(...preset.sky.sunColor);
        atmoSkyMat.uniforms.uMieStrength.value = preset.sky.mieStrength;
        atmoSkyMat.uniforms.uCloudOpacity.value = preset.sky.cloudOpacity;
      }

      sharedUniforms.uSunColor.value.setHex(preset.sunColor);
      sharedUniforms.uSssStrength.value = preset.sssStrength;
      sharedUniforms.uRimStrength.value = night ? 0.14 : (stylizedAvatar ? 0.30 : 0.22);
      sharedUniforms.uHeightFog.value = EXP_FLAGS.expFog === "height" && !night && !siege ? 1.0 : 0.0;

      post.postMat.uniforms.uBloomStrength.value = preset.bloomStrength;
      post.postMat.uniforms.uBloomThreshold.value = preset.bloomThreshold;
      post.postMat.uniforms.uVibrance.value = preset.vibrance ?? 0.08;
      post.postMat.uniforms.uDebugValue.value = EXP_FLAGS.debugPass === "value" ? 1.0 : 0.0;

      status.mode = mode;
      status.exposure = preset.exposure;
      status.atmoSky = !night && !section;
    }

    function update({ camera, walking, night, siege, section, tier, actorRoot }) {
      const mode = night ? "night" : siege ? "siege" : "day";
      const tierKey = tier < 0 ? 0 : Math.min(3, Math.max(0, tier | 0));
      const tierCfg = QUALITY_TIERS[tierKey];
      currentTierKey = tierKey;

      applyMode(mode, night, siege, section);

      if (actorRoot) {
        upgradeActorTree(actorRoot);
      }

      // Position calibration spheres cleanly in open sunlit plaza air beside/in front of player
      if (calibGreySphere && calibChromeSphere) {
        camera.getWorldDirection(camFwd);
        camFwd.y = 0;
        if (camFwd.lengthSq() < 0.001) camFwd.set(0, 0, -1);
        camFwd.normalize();
        camRight.crossVectors(camFwd, upRef).normalize();

        const base = actorRoot ? actorRoot.position : camera.position;
        const baseY = actorRoot ? actorRoot.position.y + 1.85 : camera.position.y - 0.2;
        const distAhead = actorRoot ? 1.5 : 3.2;
        calibGreySphere.position
          .copy(base)
          .addScaledVector(camFwd, distAhead)
          .addScaledVector(camRight, -1.65);
        calibGreySphere.position.y = baseY;

        calibChromeSphere.position
          .copy(base)
          .addScaledVector(camFwd, distAhead)
          .addScaledVector(camRight, 1.35);
        calibChromeSphere.position.y = baseY;

        // Project 18% grey sphere center & radius to screen pixels for exact metering
        const projC = calibGreySphere.position.clone().project(camera);
        const projEdge = calibGreySphere.position.clone().addScaledVector(camRight, 0.30).project(camera);
        const sw = renderer.domElement.clientWidth || 1280;
        const sh = renderer.domElement.clientHeight || 720;
        window.__campusLookDevCalibScreen = {
          cx: Math.round((projC.x * 0.5 + 0.5) * sw),
          cy: Math.round((-projC.y * 0.5 + 0.5) * sh),
          r: Math.max(8, Math.round(Math.abs(projEdge.x - projC.x) * 0.5 * sw)),
        };
      }

      const preset = TIME_PRESETS[mode];
      const nearActive = walking && tierCfg.nearShadow && !section;

      if (nearActive) {
        if (currentNearShadowSize !== tierCfg.nearShadowSize) {
          currentNearShadowSize = tierCfg.nearShadowSize;
          nearSun.shadow.mapSize.set(currentNearShadowSize, currentNearShadowSize);
          if (nearSun.shadow.map) {
            nearSun.shadow.map.dispose();
            nearSun.shadow.map = null;
          }
        }
        const half = tierCfg.nearHalfExtent;
        if (nearSun.shadow.camera.right !== half) {
          Object.assign(nearSun.shadow.camera, {
            left: -half,
            right: half,
            top: half,
            bottom: -half,
          });
          nearSun.shadow.camera.updateProjectionMatrix();
        }

        sun.intensity = preset.sunIntensity * 0.42;
        nearSun.intensity = preset.sunIntensity * 0.58;
        nearSun.color.setHex(preset.sunColor);
        nearSun.visible = true;
        nearSun.castShadow = true;

        const anchor = actorRoot ? actorRoot.position : camera.position;
        const texelWorld = (half * 2) / currentNearShadowSize;
        const projR = Math.round(anchor.dot(lightRight) / texelWorld) * texelWorld;
        const projU = Math.round(anchor.dot(lightUp) / texelWorld) * texelWorld;
        const projD = anchor.dot(sunDir);
        tmpTarget
          .copy(lightRight).multiplyScalar(projR)
          .addScaledVector(lightUp, projU)
          .addScaledVector(sunDir, projD);

        nearSun.target.position.copy(tmpTarget);
        nearSun.target.updateMatrixWorld();
        nearSun.position.copy(tmpTarget).addScaledVector(sunDir, 68);
        nearSun.updateMatrixWorld();
        nearSun.shadow.needsUpdate = true;
      } else {
        nearSun.visible = false;
        nearSun.castShadow = false;
        sun.intensity = preset.sunIntensity;
      }

      if (walking && actorRoot && !section) {
        contactShadowDisc.visible = true;
        contactShadowDisc.position.set(actorRoot.position.x, actorRoot.position.y + 0.03, actorRoot.position.z);
        const baseOpacity = tierCfg.contactShadow ? 0.44 : 0.26;
        contactMat.uniforms.uOpacity.value = night ? baseOpacity * 0.55 : baseOpacity;
      } else {
        contactShadowDisc.visible = false;
      }

      sharedUniforms.uDetailStrength.value = tierKey <= 1 ? 1.0 : 0.72;
      const rawDebug = debugModeNum > 0.5;
      const valueDebug = EXP_FLAGS.debugPass === "value";
      usePostThisFrame = !rawDebug && ((tierCfg.post && !section) || valueDebug);
      useGtaoThisFrame = Boolean(gtao) && usePostThisFrame && !section;
      post.postMat.uniforms.uGtaoStrength.value = useGtaoThisFrame ? 0.72 : 0.0;

      status.tier = tierKey;
      status.tierLabel = tierCfg.label;
      status.nearShadow = nearActive;
      status.nearShadowSize = nearActive ? currentNearShadowSize : 0;
      status.postActive = usePostThisFrame;
      status.gtaoActive = useGtaoThisFrame;
      status.managedMaterials = managedMaterials.size;
    }

    function render(camera) {
      const t0 = timer.begin();
      let calls = 0;
      let tris = 0;
      if (usePostThisFrame) {
        if (useGtaoThisFrame && gtao) {
          gtao.render(scene, camera, daySky, contactShadowDisc);
          calls += renderer.info?.render?.calls ?? 0;
          tris += renderer.info?.render?.triangles ?? 0;
        }
        post.syncSize();
        renderer.setRenderTarget(post.rt);
        renderer.render(scene, camera);
        calls += renderer.info?.render?.calls ?? 0;
        tris += renderer.info?.render?.triangles ?? 0;
        renderer.setRenderTarget(null);
        renderer.render(post.postScene, post.postCam);
        calls += renderer.info?.render?.calls ?? 0;
        tris += renderer.info?.render?.triangles ?? 0;
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        calls += renderer.info?.render?.calls ?? 0;
        tris += renderer.info?.render?.triangles ?? 0;
      }
      timer.end(t0, calls, tris);
    }

    function dispose() {
      timer.dispose();
      envDay.dispose();
      envNight.dispose();
      atmoSkyMat.dispose();
      contactMat.dispose();
      contactShadowDisc.geometry.dispose();
      if (calibGreySphere) {
        calibGreySphere.geometry.dispose();
        calibGreySphere.material.dispose();
        scene.remove(calibGreySphere);
      }
      if (calibChromeSphere) {
        calibChromeSphere.material.dispose();
        scene.remove(calibChromeSphere);
      }
      if (gtao) gtao.dispose();
      post.dispose();
      scene.remove(nearSun, nearSun.target, contactShadowDisc);
    }

    return { update, render, dispose, status };
  };
})();
