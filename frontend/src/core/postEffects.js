import * as THREE from 'three';

const DYNAMIC_CAR_LAYER = 2;

const VELOCITY_VERT = /* glsl */ `
  uniform mat4 uPrevMvp;
  varying vec4 vCurrClip;
  varying vec4 vPrevClip;

  void main() {
    vec4 wp = vec4(position, 1.0);
    vCurrClip = projectionMatrix * modelViewMatrix * wp;
    vPrevClip = uPrevMvp * wp;
    gl_Position = vCurrClip;
  }
`;

const VELOCITY_FRAG = /* glsl */ `
  varying vec4 vCurrClip;
  varying vec4 vPrevClip;

  void main() {
    vec2 a = vCurrClip.xy / max(0.0001, vCurrClip.w);
    vec2 b = vPrevClip.xy / max(0.0001, vPrevClip.w);
    vec2 vel = (a - b) * 0.5;
    // Clamp max streak to prevent edge smearing artifacts and encode to 0..1 around 0.5
    float len = length(vel);
    if (len > 0.065) vel *= 0.065 / len;
    gl_FragColor = vec4(vel * 7.5 + 0.5, min(1.0, len * 28.0), 1.0);
  }
`;

const COMPOSITE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tDepth;
  uniform sampler2D tVelocity;

  uniform float uTime;
  uniform float uHeatHaze;
  uniform float uGodRays;
  uniform float uMotionBlur;
  uniform float uPlayerSpeedNorm;
  uniform float uPlayerBoost;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uSunVis;
  uniform vec2 uSunScreenUv;
  uniform vec3 uSunColor;
  uniform vec3 uExhaustUv0;
  uniform vec3 uExhaustUv1;
  uniform vec2 uResolution;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float readLinearDepth(vec2 uv) {
    float z = texture2D(tDepth, uv).x;
    float zNdc = z * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / max(0.0001, (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear)));
  }

  void main() {
    vec2 uv = vUv;

    // 1. Heat Haze Distortion (distant sunlit tarmac shimmer + hot active exhaust jet distortion)
    if (uHeatHaze > 0.01) {
      float rawD = texture2D(tDepth, uv).x;
      float linD = readLinearDepth(uv);
      float tarmacBand = smoothstep(55.0, 210.0, linD) * (1.0 - step(0.9992, rawD));
      float mirageMask = tarmacBand * smoothstep(0.62, 0.36, uv.y) * smoothstep(0.08, 0.32, uv.y);

      float aspect = uResolution.x / max(1.0, uResolution.y);
      float t = uTime * 9.5;
      float n1 = noise2(vec2(uv.x * 48.0, uv.y * 62.0 - t));
      float n2 = noise2(vec2(uv.x * 96.0 + 3.1, uv.y * 118.0 - t * 1.45));
      vec2 shimmer = vec2(n1 - 0.5, (n2 - 0.5) * 1.35);

      float exhaustShimmer = 0.0;
      if (uExhaustUv0.z > 0.01) {
        vec2 d0 = (uv - uExhaustUv0.xy) * vec2(aspect, 1.0);
        float dist0 = length(d0);
        exhaustShimmer += smoothstep(0.11, 0.008, dist0) * uExhaustUv0.z;
      }
      if (uExhaustUv1.z > 0.01) {
        vec2 d1 = (uv - uExhaustUv1.xy) * vec2(aspect, 1.0);
        float dist1 = length(d1);
        exhaustShimmer += smoothstep(0.11, 0.008, dist1) * uExhaustUv1.z;
      }

      float boostAmp = 1.0 + uPlayerBoost * 0.75;
      vec2 offset = shimmer * uHeatHaze * (mirageMask * 0.0014 + exhaustShimmer * 0.0021 * boostAmp);
      uv = clamp(uv + offset, vec2(0.001), vec2(0.999));
    }

    vec4 baseSample = texture2D(tDiffuse, uv);
    vec3 color = baseSample.rgb;

    // 2. Per-Object Car & Wheel Motion Blur (reads half-res object velocity RT)
    if (uMotionBlur > 0.01) {
      vec4 velSample = texture2D(tVelocity, uv);
      vec2 objVel = (velSample.rg - 0.5) / 7.5;
      float objMask = velSample.b;
      vec2 centerDir = uv - vec2(0.5, 0.44);
      vec2 blurVec = objVel * (0.55 * uMotionBlur) * objMask;
      float bLen = length(blurVec);
      if (bLen > 0.0008) {
        vec3 acc = color;
        float wSum = 1.0;
        for (int s = 1; s <= 5; s++) {
          float fi = (float(s) / 5.0) - 0.5;
          vec2 suv = clamp(uv + blurVec * fi * 0.9, vec2(0.001), vec2(0.999));
          float wt = 1.0 - abs(fi) * 0.65;
          acc += texture2D(tDiffuse, suv).rgb * wt;
          wSum += wt;
        }
        color = mix(color, acc / wSum, clamp(objMask * uMotionBlur * 0.72, 0.0, 0.72));
      } else if (uPlayerSpeedNorm > 0.45) {
        // Subtle peripheral high-speed ground streak near bottom screen corners (>155 km/h)
        float edgeMask = smoothstep(0.32, 0.72, length(centerDir)) * smoothstep(0.45, 0.95, uPlayerSpeedNorm) * smoothstep(0.58, 0.12, uv.y);
        if (edgeMask > 0.01) {
          vec2 rDir = normalize(centerDir + vec2(0.0001)) * (0.008 * edgeMask * uMotionBlur);
          vec3 radAcc = color * 0.4
            + texture2D(tDiffuse, clamp(uv - rDir, vec2(0.001), vec2(0.999))).rgb * 0.35
            + texture2D(tDiffuse, clamp(uv - rDir * 2.0, vec2(0.001), vec2(0.999))).rgb * 0.25;
          color = mix(color, radAcc, 0.65 * edgeMask);
        }
      }
    }

    // 3. Volumetric God Rays (sunlight shafts occluded by trees, grandstands & stadium towers)
    if (uGodRays > 0.01 && uSunVis > 0.01) {
      vec2 deltaTex = (uv - uSunScreenUv);
      float sunDist = length(deltaTex);
      if (sunDist < 1.35) {
        vec2 stepUv = deltaTex * (1.0 / 16.0) * 0.88;
        vec2 sampleUv = uv;
        float illumDecay = 1.0;
        vec3 shaftAcc = vec3(0.0);
        // Jitter initial step smoothly to kill radial banding
        float dither = hash12(uv * uResolution + fract(uTime) * 19.0);
        sampleUv -= stepUv * dither;
        for (int i = 0; i < 16; i++) {
          sampleUv -= stepUv;
          if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) break;
          float d = texture2D(tDepth, sampleUv).x;
          // Sky pixels (unoccluded by trees/stadiums) radiate warm solar energy
          float isSky = smoothstep(0.9985, 0.9998, d);
          vec3 skySample = texture2D(tDiffuse, sampleUv).rgb;
          float luma = dot(skySample, vec3(0.299, 0.587, 0.114));
          shaftAcc += skySample * (isSky * illumDecay * smoothstep(0.35, 1.4, luma));
          illumDecay *= 0.91;
        }
        float radialFade = smoothstep(1.35, 0.08, sunDist);
        color += shaftAcc * (0.048 * uGodRays * uSunVis * radialFade) * mix(vec3(1.0), uSunColor, 0.55);
      }
    }

    gl_FragColor = vec4(max(color, vec3(0.0)), baseSample.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createPostEffectsPipeline(renderer) {
  let width = 1;
  let height = 1;

  const depthTex = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  depthTex.minFilter = THREE.NearestFilter;
  depthTex.magFilter = THREE.NearestFilter;

  const sceneRT = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture: depthTex,
  });

  const velocityRT = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });

  const _currVp = new THREE.Matrix4();
  const _prevVp = new THREE.Matrix4();
  let hasPrevVp = false;
  const _zeroMat = new THREE.Matrix4();
  const _sunPos = new THREE.Vector3();
  const _camFwd = new THREE.Vector3();
  const _projVec = new THREE.Vector3();
  const _exWorld = new THREE.Vector3();

  const velocityMat = new THREE.ShaderMaterial({
    uniforms: {
      uPrevMvp: { value: new THREE.Matrix4() },
    },
    vertexShader: VELOCITY_VERT,
    fragmentShader: VELOCITY_FRAG,
    depthTest: true,
    depthWrite: true,
  });

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: sceneRT.texture },
      tDepth: { value: depthTex },
      tVelocity: { value: velocityRT.texture },
      uTime: { value: 0 },
      uHeatHaze: { value: 0 },
      uGodRays: { value: 0 },
      uMotionBlur: { value: 0 },
      uPlayerSpeedNorm: { value: 0 },
      uPlayerBoost: { value: 0 },
      uCameraNear: { value: 0.25 },
      uCameraFar: { value: 1150 },
      uSunVis: { value: 0 },
      uSunScreenUv: { value: new THREE.Vector2(0.5, 0.75) },
      uSunColor: { value: new THREE.Color(0xfff1da) },
      uExhaustUv0: { value: new THREE.Vector3(0.5, 0.5, 0) },
      uExhaustUv1: { value: new THREE.Vector3(0.5, 0.5, 0) },
      uResolution: { value: new THREE.Vector2(1280, 720) },
    },
    vertexShader: COMPOSITE_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
    toneMapped: true,
  });

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, compositeMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  let dynamicCarRoots = [];
  const prevMatrices = new WeakMap();
  const clearColorTmp = new THREE.Color();

  const ensureSize = () => {
    renderer.getDrawingBufferSize(_projVec);
    const w = Math.max(1, Math.round(_projVec.x));
    const h = Math.max(1, Math.round(_projVec.y));
    if (w !== width || h !== height) {
      width = w;
      height = h;
      sceneRT.setSize(w, h);
      velocityRT.setSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
      compositeMat.uniforms.uResolution.value.set(w, h);
    }
  };

  /**
   * Registers active car roots whose child meshes participate in per-object & wheel motion blur.
   */
  const registerDynamicCarRoots = (roots = []) => {
    dynamicCarRoots = Array.isArray(roots) ? roots.filter(Boolean) : [];
    for (const root of dynamicCarRoots) {
      root.traverse((obj) => {
        if (obj.isMesh && !obj.userData?.isExhaustFlame) {
          obj.layers.enable(DYNAMIC_CAR_LAYER);
        }
      });
    }
  };

  const render = (scene, camera, opts) => {
    const {
      time = 0,
      sunDir,
      sunColor,
      heatHaze = 0,
      godRays = 0,
      motionBlur = 0,
      playerSpeedNorm = 0,
      playerBoost = 0,
      playerMesh = null,
      playerExhausts = null,
    } = opts || {};

    const needPost = heatHaze > 0.01 || godRays > 0.01 || motionBlur > 0.01;
    if (!needPost) {
      renderer.render(scene, camera);
      return;
    }

    ensureSize();

    // Update sun screen-space projection for God Rays
    let sunVis = 0;
    if (godRays > 0.01 && sunDir) {
      camera.getWorldDirection(_camFwd);
      const align = _camFwd.dot(sunDir);
      sunVis = THREE.MathUtils.clamp((align + 0.18) / 0.85, 0, 1);
      _sunPos.copy(camera.position).addScaledVector(sunDir, 400);
      _sunPos.project(camera);
      compositeMat.uniforms.uSunScreenUv.value.set(_sunPos.x * 0.5 + 0.5, _sunPos.y * 0.5 + 0.5);
      if (sunColor) compositeMat.uniforms.uSunColor.value.copy(sunColor);
    }

    // Update screen-space exhaust coordinates for active Heat Haze distortion
    compositeMat.uniforms.uExhaustUv0.value.set(0.5, 0.5, 0);
    compositeMat.uniforms.uExhaustUv1.value.set(0.5, 0.5, 0);
    if (heatHaze > 0.01 && playerMesh && Array.isArray(playerExhausts) && playerExhausts.length > 0) {
      const heatAct = Math.max(playerBoost ? 1.0 : 0.0, playerSpeedNorm * 0.42);
      if (heatAct > 0.05) {
        const setOutlet = (idx, targetVec) => {
          const out = playerExhausts[Math.min(idx, playerExhausts.length - 1)];
          _exWorld.set(out.x, out.y, out.z - 0.18).applyMatrix4(playerMesh.matrixWorld);
          _exWorld.project(camera);
          if (_exWorld.z > 0 && _exWorld.z < 1) {
            targetVec.set(_exWorld.x * 0.5 + 0.5, _exWorld.y * 0.5 + 0.5, heatAct);
          }
        };
        setOutlet(0, compositeMat.uniforms.uExhaustUv0.value);
        if (playerExhausts.length > 1) {
          setOutlet(playerExhausts.length - 1, compositeMat.uniforms.uExhaustUv1.value);
        }
      }
    }

    // 1. Render main linear scene + hardware depth into sceneRT
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(sceneRT);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    // Preserve real main-scene draw-call & triangle metrics instead of letting post quad reset renderer.info
    const prevAutoReset = renderer.info.autoReset;
    renderer.info.autoReset = false;

    // 2. Render Per-Object Car & Wheel Velocity Buffer at 0.5x resolution (when enabled)
    _currVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!hasPrevVp) {
      _prevVp.copy(_currVp);
      hasPrevVp = true;
    }
    if (motionBlur > 0.01 && dynamicCarRoots.length > 0) {
      const prevMask = camera.layers.mask;
      const prevOverride = scene.overrideMaterial;
      const prevAutoClear = renderer.autoClear;
      const prevBg = scene.background;
      const prevClearAlpha = renderer.getClearAlpha();
      renderer.getClearColor(clearColorTmp);

      try {
        renderer.setRenderTarget(velocityRT);
        renderer.setClearColor(0x808000, 1);
        renderer.clear(true, true, false);
        scene.background = null;
        camera.layers.set(DYNAMIC_CAR_LAYER);

        const hooks = [];
        for (const root of dynamicCarRoots) {
          root.traverse((obj) => {
            if (!obj.isMesh || obj.userData?.isExhaustFlame || !obj.visible) return;
            const prevHook = obj.onBeforeRender;
            const savedMat = prevMatrices.get(obj);
            const pMat = savedMat || obj.matrixWorld;
            hooks.push({ obj, prevHook });
            obj.onBeforeRender = function () {
              velocityMat.uniforms.uPrevMvp.value.multiplyMatrices(_prevVp, pMat);
              velocityMat.uniformsNeedUpdate = true;
            };
          });
        }
        scene.overrideMaterial = velocityMat;
        renderer.render(scene, camera);
        for (const { obj, prevHook } of hooks) {
          obj.onBeforeRender = prevHook;
          let stored = prevMatrices.get(obj);
          if (!stored) {
            stored = _zeroMat.clone();
            prevMatrices.set(obj, stored);
          }
          stored.copy(obj.matrixWorld);
        }
      } finally {
        scene.overrideMaterial = prevOverride;
        scene.background = prevBg;
        camera.layers.mask = prevMask;
        renderer.autoClear = prevAutoClear;
        renderer.setClearColor(clearColorTmp, prevClearAlpha);
      }
    }
    _prevVp.copy(_currVp);

    // 3. Final combined post-composite pass (Heat Haze + Per-Object Motion Blur + God Rays + ToneMap)
    compositeMat.uniforms.uTime.value = time;
    compositeMat.uniforms.uHeatHaze.value = heatHaze;
    compositeMat.uniforms.uGodRays.value = godRays;
    compositeMat.uniforms.uMotionBlur.value = motionBlur;
    compositeMat.uniforms.uPlayerSpeedNorm.value = playerSpeedNorm;
    compositeMat.uniforms.uPlayerBoost.value = playerBoost;
    compositeMat.uniforms.uCameraNear.value = camera.near;
    compositeMat.uniforms.uCameraFar.value = camera.far;
    compositeMat.uniforms.uSunVis.value = sunVis;

    renderer.setRenderTarget(prevTarget);
    renderer.render(quadScene, quadCam);
    renderer.info.autoReset = prevAutoReset;
  };

  const dispose = () => {
    sceneRT.dispose();
    velocityRT.dispose();
    depthTex.dispose();
    velocityMat.dispose();
    compositeMat.dispose();
    quadGeo.dispose();
  };

  return {
    registerDynamicCarRoots,
    render,
    dispose,
    DYNAMIC_CAR_LAYER,
  };
}
