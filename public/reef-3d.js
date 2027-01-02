import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

(() => {
  const canvas = document.getElementById('reef-3d-canvas');
  if (!canvas) return;

  let renderer;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    console.warn('3D reef unavailable:', error);
    canvas.style.display = 'none';
    return;
  }

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x06334a, 0.035);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(0, 5.2, 14.8);
  camera.lookAt(0, 1.1, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x031b32, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  scene.add(new THREE.HemisphereLight(0x9bf7f0, 0x09243b, 2));

  const sunlight = new THREE.DirectionalLight(0xb9fff7, 3);
  sunlight.position.set(-5, 10, 7);
  scene.add(sunlight);

  const aquaLight = new THREE.PointLight(0x28d9d0, 24, 18);
  aquaLight.position.set(5, 3, 2);
  scene.add(aquaLight);

  const blueLight = new THREE.PointLight(0x347dff, 16, 16);
  blueLight.position.set(-6, 1, -3);
  scene.add(blueLight);

  const material = (color, roughness = 0.7, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });

  const rockMaterials = [0x245563, 0x1b4655, 0x30616a]
    .map(color => material(color, 0.95));

  const coralMaterials = [
    0xff806e,
    0xf4b47b,
    0x68d9c5,
    0x9b8ae9
  ].map(color => new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    emissive: color,
    emissiveIntensity: 0.07
  }));

  // Rolling seabed
  const floorGeometry = new THREE.PlaneGeometry(34, 24, 48, 32);
  const floorPositions = floorGeometry.attributes.position;

  for (let i = 0; i < floorPositions.count; i++) {
    const x = floorPositions.getX(i);
    const y = floorPositions.getY(i);

    floorPositions.setZ(
      i,
      Math.sin(x * 0.42) * 0.28 +
      Math.cos(y * 0.36) * 0.22 +
      Math.sin((x + y) * 0.22) * 0.16
    );
  }

  floorGeometry.computeVertexNormals();

  const floor = new THREE.Mesh(
    floorGeometry,
    material(0x174b58, 0.96)
  );

  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -1.15, -1.8);
  scene.add(floor);

  // Irregular reef rocks
  function createRock(x, y, z, size, seed) {
    const geometry = new THREE.IcosahedronGeometry(1, 2);
    const positions = geometry.attributes.position;

    for (let i = 0; i < positions.count; i++) {
      const variation =
        1 +
        0.09 * Math.sin(i * 12.9898 * seed) +
        0.04 * Math.cos(i * 5.31);

      positions.setXYZ(
        i,
        positions.getX(i) * variation,
        positions.getY(i) * variation,
        positions.getZ(i) * variation
      );
    }

    geometry.computeVertexNormals();

    const rock = new THREE.Mesh(
      geometry,
      rockMaterials[Math.abs(Math.floor(seed * 10)) % rockMaterials.length]
    );

    rock.position.set(x, y, z);
    rock.scale.set(size * 1.25, size * 0.72, size);
    rock.rotation.set(seed, seed * 0.7, seed * 0.3);

    scene.add(rock);
  }

  [
    [-7, -0.55, -1.2, 2.2, 1.1],
    [-5.4, -0.68, 0.2, 1.25, 2.3],
    [7, -0.55, -1.5, 2.5, 3.1],
    [5.5, -0.72, 0.4, 1.2, 4.1]
  ].forEach(values => createRock(...values));

  for (let i = 0; i < 14; i++) {
    createRock(
      -8 + i * 1.2,
      -0.92 + Math.sin(i * 1.7) * 0.13,
      -5.5 + Math.cos(i) * 0.4,
      0.35 + (i % 3) * 0.16,
      i + 0.4
    );
  }

  // Organic branching coral
  function createBranch(points, radius, coralMaterial) {
    const curve = new THREE.CatmullRomCurve3(
      points.map(point => new THREE.Vector3(...point))
    );

    scene.add(new THREE.Mesh(
      new THREE.TubeGeometry(curve, 22, radius, 7, false),
      coralMaterial
    ));
  }

  function createCoralTree(x, z, height, coralMaterial, spread = 1) {
    const y = -0.85;

    createBranch([
      [x, y, z],
      [x - 0.08, y + height * 0.28, z],
      [x + 0.04, y + height * 0.62, z],
      [x, y + height, z]
    ], 0.12, coralMaterial);

    createBranch([
      [x, y + height * 0.42, z],
      [x - 0.35 * spread, y + height * 0.68, z],
      [x - 0.62 * spread, y + height * 0.78, z]
    ], 0.075, coralMaterial);

    createBranch([
      [x + 0.02, y + height * 0.58, z],
      [x + 0.35 * spread, y + height * 0.78, z],
      [x + 0.53 * spread, y + height * 0.92, z]
    ], 0.07, coralMaterial);

    createBranch([
      [x - 0.08, y + height * 0.25, z],
      [x - 0.32 * spread, y + height * 0.42, z],
      [x - 0.4 * spread, y + height * 0.55, z]
    ], 0.055, coralMaterial);
  }

  createCoralTree(-6.2, 1.1, 2.2, coralMaterials[0], 1.1);
  createCoralTree(-4.8, -1.3, 1.55, coralMaterials[2], 0.9);
  createCoralTree(6.1, 0.8, 2.35, coralMaterials[1], 1.1);
  createCoralTree(4.8, -1.5, 1.7, coralMaterials[3], 0.9);

  // Fan coral
  function createFanCoral(x, z, color) {
    const group = new THREE.Group();

    const fanMaterial = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.55,
      side: THREE.DoubleSide
    });

    for (let i = 0; i < 11; i++) {
      const angle = (i / 10 - 0.5) * 1.9;

      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.sin(angle), 1.05, 0),
        new THREE.Vector3(
          Math.sin(angle) * 1.5,
          1.65 - Math.abs(angle) * 0.28,
          0
        )
      );

      group.add(new THREE.Mesh(
        new THREE.TubeGeometry(curve, 16, 0.025, 5, false),
        fanMaterial
      ));
    }

    group.position.set(x, -0.9, z);
    scene.add(group);
  }

  createFanCoral(-7.2, -2.2, 0xd67c9d);
  createFanCoral(7.1, -2.3, 0x6bbdb7);

  // Sea grass
  const grassMaterial = material(0x35a99b, 0.8);

  for (let i = 0; i < 26; i++) {
    const x = -8 + Math.random() * 16;
    const z = -4 + Math.random() * 4;

    for (let j = 0; j < 3; j++) {
      const height = 0.65 + Math.random() * 1.15;

      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x + j * 0.12, -0.95, z),
        new THREE.Vector3(x + j * 0.12 + 0.18, -0.95 + height * 0.55, z),
        new THREE.Vector3(
          x + j * 0.12 + Math.sin(i + j) * 0.38,
          -0.95 + height,
          z
        )
      );

      scene.add(new THREE.Mesh(
        new THREE.TubeGeometry(curve, 12, 0.035, 5, false),
        grassMaterial
      ));
    }
  }

  // Oyster shell and nacre
  const oyster = new THREE.Group();
  oyster.position.set(0, -0.22, 1.45);
  oyster.scale.set(1.48, 1.15, 1.25);
  scene.add(oyster);

  const shellMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xb8c9c5,
    roughness: 0.28,
    metalness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.16,
    sheen: 1,
    sheenColor: 0x8ee9dc
  });

  const innerMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xf2d7cf,
    roughness: 0.22,
    metalness: 0.1,
    clearcoat: 1,
    sheen: 1,
    sheenColor: 0xb7ffff,
    side: THREE.DoubleSide
  });

  function createShellHalf(lift, upper = false) {
    const group = new THREE.Group();

    const outer = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.52),
      shellMaterial
    );

    outer.scale.set(1.12, 0.3, 0.83);
    outer.rotation.x = Math.PI;
    outer.position.y = lift;
    group.add(outer);

    const inner = new THREE.Mesh(
      new THREE.SphereGeometry(0.94, 48, 28, 0, Math.PI * 2, 0, Math.PI * 0.49),
      innerMaterial
    );

    inner.scale.set(1.08, 0.18, 0.79);
    inner.rotation.x = Math.PI;
    inner.position.set(0, lift + 0.055, 0.015);
    group.add(inner);

    // Raised concentric shell ridges
    for (let r = 0; r < 8; r++) {
      const ellipse = new THREE.EllipseCurve(
        0, 0,
        0.48 + r * 0.075,
        0.31 + r * 0.045,
        0,
        Math.PI * 2,
        false,
        0
      );

      const points = ellipse.getPoints(80).map(point =>
        new THREE.Vector3(point.x, 0.11 + lift, point.y)
      );

      group.add(new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(points),
          80,
          0.012,
          5,
          true
        ),
        shellMaterial
      ));
    }

    if (upper) group.rotation.x = -0.58;

    return group;
  }

  oyster.add(createShellHalf(-0.02));

  const upperShell = createShellHalf(0.38, true);
  upperShell.position.y = 0.13;
  oyster.add(upperShell);

  const pearl = new THREE.Mesh(
    new THREE.SphereGeometry(0.31, 48, 40),
    new THREE.MeshPhysicalMaterial({
      color: 0xf5fff8,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      iridescence: 1,
      iridescenceIOR: 1.42,
      iridescenceThicknessRange: [250, 620],
      emissive: 0x78dcd1,
      emissiveIntensity: 0.12
    })
  );

  pearl.position.set(0, 0.34, 0.02);
  oyster.add(pearl);

  const pearlLight = new THREE.PointLight(0x8effee, 2.4, 3.5);
  pearlLight.position.copy(pearl.position);
  oyster.add(pearlLight);

  // Fish
  const fish = [];

  function createFish(x, y, z, size, color, speed, phase) {
    const group = new THREE.Group();

    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 24, 18),
      material(color, 0.35, 0.12)
    );

    body.scale.set(1.45, 0.72, 0.58);
    group.add(body);

    const tail = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.46, 3),
      material(color, 0.4)
    );

    tail.rotation.z = Math.PI / 2;
    tail.position.x = -0.52;
    group.add(tail);

    const fin = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.36, 3),
      material(0x8ce9dd, 0.5)
    );

    fin.position.set(0, 0.22, 0);
    fin.rotation.z = Math.PI;
    group.add(fin);

    group.position.set(x, y, z);
    group.scale.setScalar(size);
    scene.add(group);

    fish.push({ group, tail, x, y, speed, phase });
  }

  createFish(-5.4, 2.5, -2.2, 1.15, 0xffc17d, 0.42, 0.2);
  createFish(-4.5, 2.1, -2.7, 0.72, 0x69d8d0, 0.5, 1.2);
  createFish(5.1, 3.1, -3.5, 0.88, 0x9ca8ff, 0.32, 2.1);
  createFish(6, 2.6, -3.8, 0.62, 0xff9b91, 0.38, 3.2);

  // Rising bubbles
  const bubbleMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x9bf8ef,
    roughness: 0.12,
    metalness: 0.08,
    transparent: true,
    opacity: 0.42,
    transmission: 0.35,
    thickness: 0.3
  });

  const bubbles = [];

  for (let i = 0; i < 30; i++) {
    const radius = 0.025 + Math.random() * 0.065;

    const bubble = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 12, 10),
      bubbleMaterial
    );

    bubble.position.set(
      (Math.random() - 0.5) * 17,
      -1 + Math.random() * 7,
      (Math.random() - 0.5) * 9 - 1
    );

    scene.add(bubble);

    bubbles.push({
      mesh: bubble,
      speed: 0.22 + Math.random() * 0.45,
      phase: Math.random() * 6
    });
  }

  // Suspended plankton particles
  const dustCount = 420;
  const dustPositions = new Float32Array(dustCount * 3);

  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 22;
    dustPositions[i * 3 + 1] = Math.random() * 9 - 1;
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 13 - 2;
  }

  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(dustPositions, 3)
  );

  const dust = new THREE.Points(
    dustGeometry,
    new THREE.PointsMaterial({
      color: 0xa8fff4,
      size: 0.025,
      transparent: true,
      opacity: 0.58,
      sizeAttenuation: true
    })
  );

  scene.add(dust);

  // Underwater light shafts
  const shafts = new THREE.Group();

  const shaftMaterial = new THREE.MeshBasicMaterial({
    color: 0x8ff8eb,
    transparent: true,
    opacity: 0.055,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  for (let i = 0; i < 7; i++) {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(
        0.18 + i * 0.04,
        0.75 + i * 0.12,
        11,
        8,
        1,
        true
      ),
      shaftMaterial
    );

    beam.position.set(-5.5 + i * 1.75, 3.1, -4.5);
    beam.rotation.z = -0.18 + i * 0.025;
    shafts.add(beam);
  }

  scene.add(shafts);

  // Responsive camera and animation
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
    camera.position.z = width < 520 ? 17.5 : 14.8;
    camera.position.y = width < 520 ? 5.6 : 5.2;
    camera.updateProjectionMatrix();
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(resize).observe(canvas);
  } else {
    window.addEventListener('resize', resize);
  }

  resize();

  canvas.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect();

    targetX = (
      (event.clientX - rect.left) / rect.width - 0.5
    ) * 1.1;

    targetY = (
      (event.clientY - rect.top) / rect.height - 0.5
    ) * 0.5;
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
      camera.position.y = (width < 520 ? 5.6 : 5.2) - pointerY;
      camera.lookAt(pointerX * 0.25, 1.05, 0);

      oyster.rotation.z = Math.sin(time * 0.42) * 0.025;
      pearl.position.y = 0.34 + Math.sin(time * 1.15) * 0.035;

      fish.forEach(item => {
        item.group.position.x =
          item.x + Math.sin(time * item.speed + item.phase) * 1.05;

        item.group.position.y =
          item.y + Math.sin(time * 1.25 + item.phase) * 0.17;

        item.group.rotation.y =
          Math.cos(time * item.speed + item.phase) > 0 ? 0 : Math.PI;

        item.tail.rotation.y =
          Math.sin(time * 7 + item.phase) * 0.42;
      });

      bubbles.forEach(item => {
        item.mesh.position.y += item.speed * delta;
        item.mesh.position.x +=
          Math.sin(time + item.phase) * delta * 0.08;

        if (item.mesh.position.y > 6.5) {
          item.mesh.position.y = -1.2;
        }
      });

      dust.rotation.y = time * 0.012;
      shafts.rotation.z = Math.sin(time * 0.18) * 0.025;
    }

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) last = performance.now();
  });
})();
