import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

(() => {
  const canvas = document.getElementById('reef-3d-canvas');
  const root = document.querySelector('.reef-scene');

  if (!canvas || !root || root.dataset.worldReady === 'true') return;
  root.dataset.worldReady = 'true';

  let renderer;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    console.warn('Oceanworkers 3D renderer unavailable:', error);
    root.dataset.worldReady = 'false';
    return;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x073b50);
  scene.fog = new THREE.FogExp2(0x073b50, 0.027);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 4.5, 13);
  camera.lookAt(0, 0.1, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setSize(1, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  if ('ACESFilmicToneMapping' in THREE) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }

  const world = new THREE.Group();
  scene.add(world);

  // -------------------------------------------------------
  // LIGHTING
  // -------------------------------------------------------

  scene.add(new THREE.HemisphereLight(0xc5fff6, 0x12394b, 2.1));

  const sun = new THREE.DirectionalLight(0xc5fff5, 3.2);
  sun.position.set(-5, 10, 7);
  scene.add(sun);

  const aquaLight = new THREE.PointLight(0x35e6d1, 34, 19);
  aquaLight.position.set(4, 3, 3);
  scene.add(aquaLight);

  const pearlLight = new THREE.PointLight(0xa8fff8, 20, 9);
  pearlLight.position.set(0, 1.1, 2.5);
  scene.add(pearlLight);

  const coralLight = new THREE.PointLight(0xffa17e, 13, 10);
  coralLight.position.set(-5, 1.5, 2);
  scene.add(coralLight);

  // -------------------------------------------------------
  // MATERIALS
  // -------------------------------------------------------

  const standard = (color, roughness = 0.65, metalness = 0) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness
    });

  const rockMaterials = [
    standard(0x245b67, 0.88),
    standard(0x32717a, 0.9),
    standard(0x174754, 0.92),
    standard(0x3a7478, 0.82)
  ];

  const coralMaterials = [
    new THREE.MeshPhysicalMaterial({
      color: 0xff806e,
      roughness: 0.36,
      clearcoat: 0.65,
      clearcoatRoughness: 0.3
    }),
    new THREE.MeshPhysicalMaterial({
      color: 0xffbd83,
      roughness: 0.38,
      clearcoat: 0.6
    }),
    new THREE.MeshPhysicalMaterial({
      color: 0x55d8c3,
      roughness: 0.38,
      clearcoat: 0.7
    }),
    new THREE.MeshPhysicalMaterial({
      color: 0x9e91ee,
      roughness: 0.38,
      clearcoat: 0.65
    }),
    new THREE.MeshPhysicalMaterial({
      color: 0xf28eb7,
      roughness: 0.4,
      clearcoat: 0.6
    })
  ];

  // -------------------------------------------------------
  // SEABED
  // -------------------------------------------------------

  const seabedGeometry = new THREE.PlaneGeometry(32, 24, 70, 50);
  const seabedPositions = seabedGeometry.attributes.position;

  for (let i = 0; i < seabedPositions.count; i++) {
    const x = seabedPositions.getX(i);
    const y = seabedPositions.getY(i);

    const wave =
      Math.sin(x * 0.32) * 0.17 +
      Math.cos(y * 0.4) * 0.14 +
      Math.sin((x + y) * 0.2) * 0.12;

    seabedPositions.setZ(i, wave);
  }

  seabedGeometry.computeVertexNormals();

  const seabed = new THREE.Mesh(
    seabedGeometry,
    new THREE.MeshStandardMaterial({
      color: 0x08717a,
      roughness: 0.96,
      metalness: 0
    })
  );

  seabed.rotation.x = -Math.PI / 2;
  seabed.position.set(0, -1.45, -1.8);
  world.add(seabed);

  // -------------------------------------------------------
  // ROCKS
  // -------------------------------------------------------

  function createRock(x, y, z, size, seed) {
    const geometry = new THREE.IcosahedronGeometry(1, 3);
    const positions = geometry.attributes.position;

    for (let i = 0; i < positions.count; i++) {
      const px = positions.getX(i);
      const py = positions.getY(i);
      const pz = positions.getZ(i);

      const variation =
        1 +
        Math.sin(px * 5 + seed) * 0.045 +
        Math.cos(py * 6 + seed * 2) * 0.035 +
        Math.sin(pz * 7 + seed) * 0.025;

      positions.setXYZ(
        i,
        px * variation,
        py * variation,
        pz * variation
      );
    }

    geometry.computeVertexNormals();

    const rock = new THREE.Mesh(
      geometry,
      rockMaterials[Math.abs(Math.floor(seed * 10)) % rockMaterials.length]
    );

    rock.position.set(x, y, z);
    rock.scale.set(size * 1.35, size * 0.85, size);
    rock.rotation.set(seed, seed * 0.6, seed * 0.4);

    world.add(rock);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(size * 1.25, 32),
      new THREE.MeshBasicMaterial({
        color: 0x031e30,
        transparent: true,
        opacity: 0.22,
        depthWrite: false
      })
    );

    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(x, -1.3, z);
    world.add(shadow);
  }

  [
    [-6.5, -0.8, 0.5, 1.8, 1.1],
    [-5.2, -0.95, -1.5, 1.2, 2.3],
    [6.5, -0.8, 0.2, 1.9, 3.1],
    [5.2, -0.9, -1.7, 1.25, 4.1],
    [-3.8, -1.1, -4.4, 0.85, 5.1],
    [3.8, -1.1, -4.5, 0.9, 6.1]
  ].forEach(values => createRock(...values));

  // -------------------------------------------------------
  // SMOOTH CORAL CLUSTERS
  // -------------------------------------------------------

  function createCoralMound(x, z, size, color, seed) {
    const group = new THREE.Group();

    const moundMaterial = new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.42,
      clearcoat: 0.7
    });

    for (let i = 0; i < 5; i++) {
      const radius = size * (0.34 + Math.sin(i * 2.4 + seed) * 0.08);
      const height = size * (0.65 + (i % 3) * 0.22);

      const geometry = new THREE.SphereGeometry(radius, 32, 24);
      const mound = new THREE.Mesh(geometry, moundMaterial);

      mound.position.set(
        (i - 2) * size * 0.3,
        height * 0.35,
        Math.cos(i * 2 + seed) * size * 0.17
      );

      mound.scale.set(1, height / radius, 0.85);
      group.add(mound);
    }

    group.position.set(x, -1.1, z);
    world.add(group);
  }

  createCoralMound(-6.1, -1.1, 1.1, 0x128e91, 1);
  createCoralMound(6.1, -1.3, 1.2, 0x176c89, 2);
  createCoralMound(-4.5, -4.1, 0.75, 0x1a8588, 3);
  createCoralMound(4.5, -4.2, 0.8, 0x176d85, 4);

  // -------------------------------------------------------
  // TAPERED CORAL BRANCHES
  // -------------------------------------------------------

  function createBranch(points, radius, material) {
    const curve = new THREE.CatmullRomCurve3(
      points.map(point => new THREE.Vector3(...point))
    );

    const segments = 18;
    const radialSegments = 10;
    const frames = curve.computeFrenetFrames(segments, false);

    const vertices = [];
    const indices = [];
    const normals = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const point = curve.getPointAt(t);

      const taper = 1 - Math.pow(t, 0.8) * 0.72;
      const currentRadius = radius * taper;

      for (let j = 0; j <= radialSegments; j++) {
        const angle = (j / radialSegments) * Math.PI * 2;

        const normal = new THREE.Vector3()
          .copy(frames.normals[i])
          .multiplyScalar(Math.cos(angle))
          .add(
            frames.binormals[i].clone().multiplyScalar(Math.sin(angle))
          );

        const vertex = point.clone().addScaledVector(normal, currentRadius);

        vertices.push(vertex.x, vertex.y, vertex.z);
        normals.push(normal.x, normal.y, normal.z);

        if (i < segments && j < radialSegments) {
          const a = i * (radialSegments + 1) + j;
          const b = a + radialSegments + 1;

          indices.push(a, b, a + 1);
          indices.push(b, b + 1, a + 1);
        }
      }
    }

    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(vertices, 3)
    );

    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(normals, 3)
    );

    geometry.setIndex(indices);

    const branch = new THREE.Mesh(geometry, material);
    world.add(branch);
    return branch;
  }

  function createBranchingCoral(x, z, height, material, spread = 1) {
    const base = -1.0;

    createBranch([
      [x, base, z],
      [x + 0.05, base + height * 0.32, z],
      [x - 0.04, base + height * 0.68, z],
      [x + 0.03, base + height, z]
    ], 0.22, material);

    createBranch([
      [x, base + height * 0.35, z],
      [x - 0.32 * spread, base + height * 0.56, z],
      [x - 0.65 * spread, base + height * 0.83, z]
    ], 0.15, material);

    createBranch([
      [x, base + height * 0.55, z],
      [x + 0.34 * spread, base + height * 0.72, z],
      [x + 0.67 * spread, base + height * 0.96, z]
    ], 0.13, material);

    createBranch([
      [x - 0.02, base + height * 0.22, z],
      [x - 0.42 * spread, base + height * 0.42, z],
      [x - 0.5 * spread, base + height * 0.63, z]
    ], 0.11, material);
  }

  createBranchingCoral(-6.0, 0.9, 2.1, coralMaterials[0], 1.1);
  createBranchingCoral(-4.5, -1.9, 1.5, coralMaterials[2], 0.9);
  createBranchingCoral(6.0, 0.8, 2.2, coralMaterials[1], 1.1);
  createBranchingCoral(4.4, -1.8, 1.55, coralMaterials[3], 0.9);

  // -------------------------------------------------------
  // SEA ANEMONES
  // -------------------------------------------------------

  const anemones = [];

  function createAnemone(x, z, color) {
    const group = new THREE.Group();

    const base = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 24, 18),
      standard(0x247b7d, 0.65)
    );

    base.scale.set(1.1, 0.65, 1);
    base.position.y = -0.9;
    group.add(base);

    const tentacleMaterial = new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.35,
      clearcoat: 0.7
    });

    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const length = 0.45 + (i % 4) * 0.12;

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(
          Math.cos(angle) * 0.12,
          -0.8,
          Math.sin(angle) * 0.12
        ),
        new THREE.Vector3(
          Math.cos(angle) * 0.24,
          -0.8 + length * 0.5,
          Math.sin(angle) * 0.24
        ),
        new THREE.Vector3(
          Math.cos(angle + 0.18) * 0.32,
          -0.8 + length,
          Math.sin(angle + 0.18) * 0.32
        )
      ]);

      const tentacle = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 12, 0.055, 8, false),
        tentacleMaterial
      );

      group.add(tentacle);
    }

    group.position.set(x, 0, z);
    world.add(group);

    anemones.push(group);
  }

  createAnemone(-5.0, 1.8, 0xff9bb8);
  createAnemone(5.0, 1.9, 0x9e9bff);

  // -------------------------------------------------------
  // SEA GRASS
  // -------------------------------------------------------

  const grassMaterials = [
    standard(0x35c5a6, 0.5),
    standard(0x1e998e, 0.6),
    standard(0x77d5bb, 0.5)
  ];

  const grass = [];

  for (let i = 0; i < 48; i++) {
    const x = -7.2 + Math.random() * 14.4;
    const z = -4.8 + Math.random() * 4.2;

    for (let j = 0; j < 3; j++) {
      const height = 0.55 + Math.random() * 1.1;
      const offset = (j - 1) * 0.12;

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x + offset, -1.1, z),
        new THREE.Vector3(x + offset + 0.12, -0.65, z),
        new THREE.Vector3(
          x + offset + Math.sin(i + j) * 0.3,
          -1.1 + height,
          z
        )
      ]);

      const blade = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 12, 0.035, 7, false),
        grassMaterials[j]
      );

      world.add(blade);
      grass.push({ blade, x, z, phase: i + j });
    }
  }

  // -------------------------------------------------------
  // OYSTER MODEL
  // -------------------------------------------------------

  const oyster = new THREE.Group();
  oyster.position.set(0, -0.15, 1.6);
  oyster.scale.set(1.48, 1.48, 1.48);
  world.add(oyster);

  const shellOuter = new THREE.MeshPhysicalMaterial({
    color: 0xc7d5d1,
    roughness: 0.26,
    metalness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    sheen: 1,
    sheenColor: 0x91e8e0
  });

  const shellInner = new THREE.MeshPhysicalMaterial({
    color: 0xffd9d8,
    roughness: 0.19,
    metalness: 0.08,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    sheen: 1,
    sheenColor: 0xc8ffff,
    side: THREE.DoubleSide
  });

  const hingeMaterial = standard(0x8dabae, 0.3, 0.35);

  function createShellHalf(isUpper = false) {
    const group = new THREE.Group();

    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(
        1,
        64,
        48,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.52
      ),
      shellOuter
    );

    shell.scale.set(1.15, 0.34, 0.86);
    shell.rotation.x = Math.PI;
    group.add(shell);

    const inner = new THREE.Mesh(
      new THREE.SphereGeometry(
        0.94,
        64,
        40,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.49
      ),
      shellInner
    );

    inner.scale.set(1.1, 0.2, 0.82);
    inner.rotation.x = Math.PI;
    inner.position.y = 0.045;
    group.add(inner);

    // Shell ridges
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2;

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.09, 0),
        new THREE.Vector3(
          Math.cos(angle) * 0.42,
          0.12,
          Math.sin(angle) * 0.3
        ),
        new THREE.Vector3(
          Math.cos(angle) * 0.84,
          0.11,
          Math.sin(angle) * 0.61
        ),
        new THREE.Vector3(
          Math.cos(angle) * 1.05,
          0.055,
          Math.sin(angle) * 0.78
        )
      ]);

      group.add(new THREE.Mesh(
        new THREE.TubeGeometry(curve, 18, 0.012, 5, false),
        shellInner
      ));
    }

    // Scalloped outer edge
    for (let i = 0; i < 28; i++) {
      const angle = (i / 28) * Math.PI * 2;

      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 12, 10),
        shellOuter
      );

      bead.position.set(
        Math.cos(angle) * 1.08,
        0.05,
        Math.sin(angle) * 0.8
      );

      group.add(bead);
    }

    if (isUpper) {
      group.rotation.x = -0.58;
      group.position.y = 0.17;
    }

    return group;
  }

  const lowerShell = createShellHalf(false);
  oyster.add(lowerShell);

  const upperShell = createShellHalf(true);
  oyster.add(upperShell);

  const hinge = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 24, 18),
    hingeMaterial
  );

  hinge.position.set(0, 0.02, -0.67);
  oyster.add(hinge);

  // -------------------------------------------------------
  // PEARL
  // -------------------------------------------------------

  const pearlMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.07,
    metalness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    iridescence: 1,
    iridescenceIOR: 1.42,
    iridescenceThicknessRange: [300, 650],
    emissive: 0x64dcd1,
    emissiveIntensity: 0.16
  });

  const pearl = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 64, 48),
    pearlMaterial
  );

  pearl.position.set(0, 0.34, 0.08);
  oyster.add(pearl);

  const pearlHalo = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 32, 24),
    new THREE.MeshBasicMaterial({
      color: 0x8afff1,
      transparent: true,
      opacity: 0.09,
      side: THREE.BackSide
    })
  );

  pearlHalo.position.copy(pearl.position);
  oyster.add(pearlHalo);

  // -------------------------------------------------------
  // FISH
  // -------------------------------------------------------

  const fish = [];

  const fishMaterials = [
    standard(0xffc27d, 0.32, 0.1),
    standard(0x73e5dc, 0.3, 0.08),
    standard(0xa8a2ff, 0.3, 0.1),
    standard(0xff9db3, 0.3, 0.08)
  ];

  function createFish(x, y, z, size, material, speed, phase) {
    const group = new THREE.Group();

    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 40, 28),
      material
    );

    body.scale.set(1.55, 0.8, 0.75);
    group.add(body);

    const tailPivot = new THREE.Group();
    tailPivot.position.x = -0.45;
    group.add(tailPivot);

    const tail = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 24, 18),
      material
    );

    tail.scale.set(0.25, 1.2, 0.12);
    tail.position.x = -0.2;
    tailPivot.add(tail);

    const finMaterial = standard(0xa6fff0, 0.4);

    const dorsal = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.38, 24),
      finMaterial
    );

    dorsal.rotation.z = -Math.PI / 2;
    dorsal.position.set(0.05, 0.25, 0);
    group.add(dorsal);

    const eyeMaterial = standard(0x06202c, 0.15);

    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      eyeMaterial
    );

    eye.position.set(0.32, 0.08, 0.22);
    group.add(eye);

    const eyeHighlight = new THREE.Mesh(
      new THREE.SphereGeometry(0.015, 10, 8),
      standard(0xffffff, 0.1)
    );

    eyeHighlight.position.set(0.34, 0.1, 0.255);
    group.add(eyeHighlight);

    group.position.set(x, y, z);
    group.scale.setScalar(size);
    world.add(group);

    fish.push({ group, tailPivot, x, y, speed, phase });
  }

  createFish(-5.1, 2.4, -2.7, 0.95, fishMaterials[0], 0.34, 0.2);
  createFish(-4.2, 1.9, -3.2, 0.65, fishMaterials[1], 0.43, 1.2);
  createFish(5.0, 2.9, -3.8, 0.85, fishMaterials[2], 0.3, 2.1);
  createFish(5.9, 2.4, -4.0, 0.58, fishMaterials[3], 0.38, 3.2);

  // -------------------------------------------------------
  // BUBBLES
  // -------------------------------------------------------

  const bubbles = [];

  const bubbleMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xbafffa,
    roughness: 0.08,
    metalness: 0.06,
    transparent: true,
    opacity: 0.48,
    transmission: 0.4,
    thickness: 0.35
  });

  for (let i = 0; i < 34; i++) {
    const radius = 0.025 + Math.random() * 0.065;

    const bubble = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 20, 16),
      bubbleMaterial
    );

    bubble.position.set(
      (Math.random() - 0.5) * 17,
      -1 + Math.random() * 7,
      (Math.random() - 0.5) * 9 - 1
    );

    world.add(bubble);

    bubbles.push({
      mesh: bubble,
      speed: 0.2 + Math.random() * 0.45,
      phase: Math.random() * 6
    });
  }

  // -------------------------------------------------------
  // PLANKTON PARTICLES
  // -------------------------------------------------------

  const particleCount = 520;
  const particlePositions = new Float32Array(particleCount * 3);

  for (let i = 0; i < particleCount; i++) {
    particlePositions[i * 3] = (Math.random() - 0.5) * 22;
    particlePositions[i * 3 + 1] = Math.random() * 9 - 1;
    particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 14 - 2;
  }

  const particleGeometry = new THREE.BufferGeometry();

  particleGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(particlePositions, 3)
  );

  const particles = new THREE.Points(
    particleGeometry,
    new THREE.PointsMaterial({
      color: 0xb5fff5,
      size: 0.035,
      transparent: true,
      opacity: 0.6,
      sizeAttenuation: true
    })
  );

  world.add(particles);

  // -------------------------------------------------------
  // UNDERWATER LIGHT SHAFTS
  // -------------------------------------------------------

  const shafts = new THREE.Group();

  const shaftMaterial = new THREE.MeshBasicMaterial({
    color: 0xa5fff1,
    transparent: true,
    opacity: 0.055,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  for (let i = 0; i < 8; i++) {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(
        0.12 + i * 0.04,
        0.6 + i * 0.12,
        12,
        12,
        1,
        true
      ),
      shaftMaterial
    );

    beam.position.set(-6.2 + i * 1.75, 3.2, -5);
    beam.rotation.z = -0.17 + i * 0.035;
    shafts.add(beam);
  }

  world.add(shafts);

  // -------------------------------------------------------
  // CAMERA AND ANIMATION
  // -------------------------------------------------------

  let width = 1;
  let height = 1;
  let pointerX = 0;
  let pointerY = 0;
  let targetX = 0;
  let targetY = 0;
  let last = 0;

  const reducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)'
  ).matches;

  function resize() {
    const rect = canvas.getBoundingClientRect();

    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);

    renderer.setSize(width, height, false);

    camera.aspect = width / height;
    camera.position.z = width < 520 ? 14.8 : 13;
    camera.position.y = width < 520 ? 4.9 : 4.5;
    camera.updateProjectionMatrix();
  }

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(resize);
    observer.observe(root);
  } else {
    window.addEventListener('resize', resize);
  }

  resize();

  canvas.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect();

    targetX = (
      (event.clientX - rect.left) / rect.width - 0.5
    ) * 0.65;

    targetY = (
      (event.clientY - rect.top) / rect.height - 0.5
    ) * 0.3;
  }, { passive: true });

  canvas.addEventListener('pointerleave', () => {
    targetX = 0;
    targetY = 0;
  });

  function animate(now) {
    requestAnimationFrame(animate);

    if (document.hidden) return;

    const time = now * 0.001;
    const delta = Math.min(0.04, (now - last) / 1000 || 0.016);
    last = now;

    if (!reducedMotion) {
      pointerX += (targetX - pointerX) * 0.025;
      pointerY += (targetY - pointerY) * 0.025;

      camera.position.x = pointerX;
      camera.position.y = (width < 520 ? 4.9 : 4.5) - pointerY;
      camera.lookAt(pointerX * 0.2, 0.1, 0);

      oyster.rotation.z = Math.sin(time * 0.42) * 0.025;
      oyster.position.y = -0.15 + Math.sin(time * 0.65) * 0.055;

      pearl.position.y = 0.34 + Math.sin(time * 1.2) * 0.035;
      pearlHalo.scale.setScalar(1 + Math.sin(time * 1.4) * 0.045);

      fish.forEach(item => {
        item.group.position.x =
          item.x + Math.sin(time * item.speed + item.phase) * 1.05;

        item.group.position.y =
          item.y + Math.sin(time * 1.2 + item.phase) * 0.15;

        item.group.rotation.y =
          Math.cos(time * item.speed + item.phase) > 0 ? 0 : Math.PI;

        item.tailPivot.rotation.y =
          Math.sin(time * 7 + item.phase) * 0.45;
      });

      bubbles.forEach(item => {
        item.mesh.position.y += item.speed * delta;
        item.mesh.position.x +=
          Math.sin(time + item.phase) * delta * 0.08;

        if (item.mesh.position.y > 6.5) {
          item.mesh.position.y = -1.3;
        }
      });

      grass.forEach(item => {
        item.blade.rotation.z =
          Math.sin(time * 1.1 + item.phase) * 0.08;
      });

      anemones.forEach((item, index) => {
        item.rotation.z = Math.sin(time * 0.8 + index) * 0.035;
      });

      particles.rotation.y = time * 0.012;
      shafts.rotation.z = Math.sin(time * 0.18) * 0.025;
      pearlLight.intensity = 18 + Math.sin(time * 1.8) * 3;
    }

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);

  // Remove the flat CSS pearl emblem that previously covered
  // the 3D oyster. Keep the descriptive label visible.
  const style = document.createElement('style');

  style.textContent = `
    .reef-scene.reef-3d-ready .reef-emblem {
      display: none !important;
    }

    .reef-scene.reef-3d-ready .reef-centerpiece {
      top: auto !important;
      bottom: 20px !important;
      width: 100% !important;
      pointer-events: none;
    }

    .reef-scene.reef-3d-ready .reef-location-label {
      text-shadow: 0 2px 8px rgba(0,0,0,.7);
    }

    .reef-scene.reef-3d-ready .reef-centerpiece strong {
      text-shadow: 0 2px 10px rgba(0,0,0,.75);
    }
  `;

  document.head.appendChild(style);

  root.classList.add('reef-3d-ready');

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) last = performance.now();
  });
})();
