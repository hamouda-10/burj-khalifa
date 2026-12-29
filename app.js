(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const root = document.documentElement;
  const scenes = $$(".scene");
  const navLinks = $$(".rail a, #menu nav a, .desk-nav a");
  const end = scenes.length - 1; // 7 (8 scenes total: 0..7)
  const COVER_HOLD = 0.88; // Virtual scroll span reserved for Day -> Night cover transition
  const TOTAL_SPAN = end + COVER_HOLD;

  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const reduced = () => motionQuery.matches || !window.gsap;

  const next = $(".next");
  const rail = $(".rail");
  const stage = $(".stage");
  const scrollFill = $("#scroll-fill");
  const hudAlt = $("#hud-alt");
  const [cover, tower, lobby, homes, penthouse, pool, lounge, finale] = scenes;

  const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));
  const range = (a, b, v) => clamp((v - a) / (b - a));
  const smooth = x => x * x * (3 - 2 * x);
  const lerpNum = (a, b, t) => a + (b - a) * t;

  const pointers = { x: 0, y: 0 };
  let current = -1, frame = 0, distance = 0, animated, context, fly;
  let position = 0, target = 0, last = 0, prevPosition = 0, velocity = 0;
  let pointerX = 0, pointerY = 0;
  let skyOverride = null; // null = scroll-driven Day->Night; 'day' | 'night' on manual click while stationary
  let lastSkyNight = false;
  let planeEnabled = true;

  // Live storage keys
  const STORE_FAVS = "burj_fav_units_v1";
  const STORE_BOOKINGS = "burj_bookings_v1";
  const readJSON = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; }
    catch { return fallback; }
  };
  const writeJSON = (key, val) => {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  };

  let favorites = new Set(readJSON(STORE_FAVS, []));
  let bookings = readJSON(STORE_BOOKINGS, []);

  // Scene nodes cache
  const nodes = scenes.map(scene => ({
    scene,
    copy: $(".copy", scene),
    lens: $(".lens", scene),
    detail: $(".detail", scene),
    west: $(".west", scene),
    visible: null
  }));

  const sky = $(".plate"), peak = $(".tower"), birds = $(".flock");
  const background = $(".backdrop");
  const duskLayers = $$(".cover .dusk");
  const coverClouds = $$(".cover .vapor img");
  const words = $("h1"), east = $(".east"), west = $(".west");
  const caption = $("span", next);
  const labels = [
    "شاهد الليل والبرج",
    "البهو والكونسيرج",
    "المساكن والمخططات",
    "الأجنحة والتمويل",
    "المرافق والسباحة",
    "الموقع واللاونج",
    "احجز معاينة",
    "العودة للبداية"
  ];
  let nextIndex = -1;
  const coverControls = $(".cover-controls"), placeMeta = $(".place-meta");
  const skyButtons = $$("[data-sky]");
  const planeToggle = $(".plane-toggle");
  const airspace = $("#emirates-airspace");
  const planeWrap = $("#emirates-wrap");
  const contrails = $$(".contrail", planeWrap);

  // Target scene altitude map (for the subtle HUD readout while scrolling)
  const sceneAltitudes = [0, 140, 22, 260, 520, 274, 442, 828];

  // ============== Live Dubai Clock (Asia/Dubai) ==============
  const dubaiClockEl = $("#dubai-clock");
  function updateDubaiClock() {
    if (!dubaiClockEl) return;
    try {
      const fmt = new Intl.DateTimeFormat("ar-AE", {
        timeZone: "Asia/Dubai",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
      dubaiClockEl.textContent = "دبي " + fmt.format(new Date());
    } catch {
      dubaiClockEl.textContent = "دبي GST";
    }
  }
  updateDubaiClock();
  setInterval(updateDubaiClock, 30000);

  // ============== Plane Toggle ==============
  if (planeToggle) {
    planeToggle.addEventListener("click", () => {
      planeEnabled = !planeEnabled;
      planeToggle.setAttribute("aria-pressed", String(planeEnabled));
      root.classList.toggle("plane-hidden", !planeEnabled);
    });
  }

  // ============== Scroll Mapping Helpers ==============
  // raw in [0 .. TOTAL_SPAN]
  // sceneProgress = 0 during Day->Night hold, then [0 .. end] across remaining scenes.
  function rawToScene(raw) {
    return raw <= COVER_HOLD ? 0 : raw - COVER_HOLD;
  }
  function sceneToRaw(sceneIndex) {
    return sceneIndex <= 0 ? 0 : sceneIndex + COVER_HOLD;
  }

  function findScene(hash) {
    return scenes.findIndex(section => "#" + section.id === hash);
  }

  function active(index) {
    if (current === index) return;
    current = index;
    const hash = "#" + scenes[index].id;
    navLinks.forEach(link => {
      if (link.hash === hash) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    if (!animated) return;
    scenes.forEach((s, i) => { s.inert = i !== index; });
    rail.style.visibility = index ? "visible" : "hidden";
  }

  function setSkyButtonsUI(isNight) {
    if (lastSkyNight === isNight) return;
    lastSkyNight = isNight;
    skyButtons.forEach(b => {
      const pressed = (b.dataset.sky === "night") === isNight;
      b.setAttribute("aria-pressed", String(pressed));
    });
    root.classList.toggle("night-global", isNight);
  }

  function onward(raw, sceneProgress) {
    let index;
    if (raw < COVER_HOLD * 0.65) {
      index = 0;
    } else {
      index = Math.min(end, Math.floor(sceneProgress + 0.25));
    }
    const targetHref = index === 0 && raw < COVER_HOLD * 0.55
      ? "#tower"
      : "#" + scenes[(index + 1) % scenes.length].id;

    if (nextIndex !== index || next.getAttribute("href") !== targetHref) {
      nextIndex = index;
      next.href = targetHref;
      next.classList.toggle("ascending", index === end);
      const labelText = (index === 0 && raw < COVER_HOLD * 0.48)
        ? "استكشف الليل والبرج"
        : (index === 0 ? "اكتشف البرج" : labels[index]);
      next.setAttribute("aria-label", labelText);
      caption.textContent = labelText;
    }
    const between = raw < COVER_HOLD ? 0 : Math.abs(sceneProgress - Math.round(sceneProgress));
    caption.style.opacity = 1 - smooth(range(0.14, 0.26, between));
  }

  // ============== Setback Wipe Clips ==============
  function skyline(t, fromAbove) {
    const heights = [0.24, 0.17, 0.10, 0, 0.06, 0.14, 0.21];
    const path = [fromAbove ? "0 0" : "0 100%"];
    heights.forEach((lag, i) => {
      const h = smooth(range(lag, lag + 0.76, t));
      const y = ((fromAbove ? h : 1 - h) * 100).toFixed(3) + "%";
      path.push((i * 100 / 7) + "% " + y, ((i + 1) * 100 / 7) + "% " + y);
    });
    path.push(fromAbove ? "100% 0" : "100% 100%");
    return "polygon(" + path.join(",") + ")";
  }

  function clip(index, t) {
    if (!index || t >= 1) return "none";
    if (index === 1 || index === 7) return skyline(t, index === 7);
    if (index === 2 || index === 5) {
      const gap = (1 - smooth(t)) * 100;
      return "inset(0 0 0 " + gap + "%)";
    }
    if (index === 3 || index === 6) {
      const gap = (1 - smooth(t)) * 100;
      return "inset(0 " + (gap / 2) + "%)";
    }
    // Scene 4 (penthouse): vertical sunrise veil reveal
    const gap = (1 - smooth(t)) * 100;
    return "inset(" + gap + "% 0 0 0)";
  }

  function show(el, fraction) {
    if (!el) return;
    el.style.opacity = fraction;
    el.style.visibility = fraction > 0.01 ? "visible" : "hidden";
  }

  // ============== Emirates A380 Scroll Flight Choreography ==============
  // Keyframes along normalized raw progress [0 .. TOTAL_SPAN]
  // Coordinates: x in vw (-35..125), y in vh, scale, rot (deg), opacity, mood
  const FLIGHT_KEYS = [
    { r: 0.00, x: -24, y: 20, s: 0.56, rot: -5.5, o: 0.94 }, // Entering high left sunrise sky
    { r: 0.42, x: 26,  y: 13, s: 0.84, rot: -3.2, o: 0.98 }, // Soaring above sky during day->night
    { r: 0.88, x: 64,  y: 10, s: 1.00, rot: -1.8, o: 0.96 }, // Sweeping past the spire into dusk
    { r: 1.48, x: 112, y: 6,  s: 1.08, rot: -3.8, o: 0.85 }, // Smoothly exiting right across #tower
    { r: 1.72, x: 124, y: 5,  s: 1.08, rot: -3.8, o: 0.00 }, // Completely faded offscreen right
    { r: 1.92, x: -30, y: 12, s: 0.54, rot: -1.5, o: 0.00 }, // Invisible reset offscreen left
    { r: 2.55, x: 10,  y: 10, s: 0.64, rot: -1.8, o: 0.44 }, // Distant subtle cruise above lobby
    { r: 3.35, x: 52,  y: 8,  s: 0.72, rot: -2.2, o: 0.48 }, // Quiet upper pass across living view
    { r: 3.85, x: 114, y: 6,  s: 0.76, rot: -2.8, o: 0.00 }, // Smooth fade exiting right
    { r: 4.02, x: -28, y: 16, s: 0.68, rot: -4.2, o: 0.00 }, // Invisible reset offscreen left
    { r: 4.55, x: 22,  y: 12, s: 0.88, rot: -2.6, o: 0.92 }, // Majestic glide above sunrise clouds (#penthouse)
    { r: 5.25, x: 74,  y: 13, s: 0.86, rot: 0.8,  o: 0.72 }, // Banking across pool horizon (#amenities)
    { r: 5.75, x: 116, y: 15, s: 0.76, rot: 1.6,  o: 0.00 }, // Fade exiting right
    { r: 5.95, x: -28, y: 18, s: 0.60, rot: -4.6, o: 0.00 }, // Invisible reset offscreen left
    { r: 6.65, x: 18,  y: 13, s: 0.80, rot: -3.0, o: 0.88 }, // Blue-hour pass over Downtown Dubai (#lounge)
    { r: 7.45, x: 46,  y: 14, s: 0.96, rot: -2.4, o: 0.95 }, // Heroic twilight crossing (#enquire)
    { r: 7.88, x: 64,  y: 11, s: 0.92, rot: -3.2, o: 0.90 }  // Holding gracefully in starry night sky
  ];

  function sampleFlight(raw) {
    if (raw <= FLIGHT_KEYS[0].r) return FLIGHT_KEYS[0];
    const lastKey = FLIGHT_KEYS[FLIGHT_KEYS.length - 1];
    if (raw >= lastKey.r) return lastKey;
    for (let i = 0; i < FLIGHT_KEYS.length - 1; i++) {
      const a = FLIGHT_KEYS[i], b = FLIGHT_KEYS[i + 1];
      if (raw >= a.r && raw <= b.r) {
        // Hard teleport between invisible reset frames so it never flies backward visibly
        if (a.o === 0 && b.o > 0 && (raw - a.r) < 0.01) return b;
        const u = (raw - a.r) / (b.r - a.r);
        // Smooth ease only when crossing visibility boundaries
        const t = (a.x > b.x + 40) ? (u < 0.5 ? 0 : 1) : smooth(u);
        return {
          x: lerpNum(a.x, b.x, t),
          y: lerpNum(a.y, b.y, t),
          s: lerpNum(a.s, b.s, t),
          rot: lerpNum(a.rot, b.rot, t),
          o: lerpNum(a.o, b.o, t)
        };
      }
    }
    return lastKey;
  }

  function paintFlight(raw, sceneProgress, dayToNight) {
    if (!planeWrap || !airspace) return;
    const f = sampleFlight(raw);
    const speedStretch = Math.min(1.65, 1 + Math.abs(velocity) * 28);
    const bob = Math.sin(raw * Math.PI * 1.4) * 5;
    const px = f.x + (-pointers.x * 1.15);
    const py = f.y + (-pointers.y * 0.8);

    // Avoid teleport artifact when resetting across the offscreen left seam
    const hideJump = f.o < 0.02;
    planeWrap.style.opacity = hideJump ? 0 : f.o.toFixed(3);
    planeWrap.style.transform =
      `translate3d(${px.toFixed(2)}vw, calc(${py.toFixed(2)}vh + ${bob.toFixed(1)}px), 0) ` +
      `scale(${f.s.toFixed(3)}) rotate(${(f.rot + velocity * -18).toFixed(2)}deg)`;

    contrails.forEach(c => {
      c.style.transform = `scaleX(${speedStretch.toFixed(2)})`;
      c.style.opacity = (0.4 + Math.min(0.45, Math.abs(velocity) * 14)).toFixed(2);
    });

    // Dynamic lighting mood syncing with Day->Night & scene time of day
    const isGolden = sceneProgress >= 3.45 && sceneProgress < 4.55;
    const isDusk = dayToNight > 0.5 || sceneProgress >= 5.55;
    airspace.classList.toggle("golden-mode", isGolden && !isDusk);
    airspace.classList.toggle("dusk-mode", isDusk && !isGolden);
  }

  // ============== Master Scroll Paint ==============
  function paint(raw) {
    const x = pointers.x, y = pointers.y;
    const sceneProgress = rawToScene(raw);

    // Scroll-driven single Day -> Night transition right on the Cover!
    const scrollNight = smooth(range(0.05, 0.58, raw));
    const dayToNight = skyOverride === "day"
      ? 0
      : (skyOverride === "night" ? 1 : scrollNight);

    // Update Sun/Moon toggle state automatically as the user scrolls
    setSkyButtonsUI(dayToNight >= 0.5);

    // Top hairline scroll progress
    if (scrollFill) {
      scrollFill.style.transform = `scaleX(${(raw / TOTAL_SPAN).toFixed(4)})`;
    }

    // Smooth elevation readout inside the vertical rail
    if (hudAlt) {
      const i0 = Math.floor(sceneProgress);
      const i1 = Math.min(end, i0 + 1);
      const altM = Math.round(lerpNum(sceneAltitudes[i0], sceneAltitudes[i1], sceneProgress - i0));
      hudAlt.textContent = altM + " م";
    }

    active(Math.min(end, Math.floor(sceneProgress + 0.42)));

    nodes.forEach((node, i) => {
      const d = sceneProgress - i;
      const enter = range(-0.69, -0.14, d);
      const exit = range(0.31, 0.86, d);
      const visible = (!i || enter > 0) && (i === end || exit < 1);
      const { scene, lens, detail, copy } = node;

      if (visible !== node.visible) {
        node.visible = visible;
        scene.classList.toggle("offstage", !visible);
        scene.style.visibility = visible ? "visible" : "hidden";
        if (!visible) scene.style.clipPath = "none";
      }
      if (!visible) return;
      scene.style.clipPath = clip(i, enter);

      if (!i) {
        // Cover choreography: first gently transitions Day->Night while pinned, then zooms into #tower
        const holdBreath = range(0, COVER_HOLD, raw) * 0.06;
        const zoom = range(0, 0.86, d);
        const lift = zoom * (1.5 - 0.5 * zoom);

        sky.style.transform = `translate3d(calc(-50% + ${x * 4}px), ${y * 3}px, 0)`;
        background.style.transform = `scale(${1.012 + holdBreath + zoom * 0.18})`;
        peak.style.transform = `scale(${1.012 + holdBreath + lift * 1.28})`;

        // Day -> Night crossfade directly tied to scroll progress!
        duskLayers.forEach(img => { img.style.opacity = dayToNight.toFixed(3); });
        const cloudBright = lerpNum(1, 0.38, dayToNight);
        const cloudSat = lerpNum(1, 0.92, dayToNight);
        coverClouds.forEach(img => {
          img.style.filter = `brightness(${cloudBright.toFixed(3)}) saturate(${cloudSat.toFixed(3)})`;
        });
        cover.classList.toggle("night", dayToNight >= 0.5);

        // Keep title crisp through Day->Night, zoom out as #tower sweeps up
        words.style.transform = `translate3d(${-6 * x}px, ${-d * 34}%, 0) scale(${1 + d * 0.34})`;
        show(words, 1 - smooth(range(0.03, 0.36, d)));

        // Birds drift left & fade out into the dusk sky
        birds.style.transform = `translate3d(${-dayToNight * 34 - d * 165 - x * 8}%, ${-dayToNight * 14 + d * -98 - y * 6}%, 0)`;
        birds.style.opacity = (0.74 * (1 - dayToNight)).toFixed(3);

        west.style.transform = `translate3d(calc(${-lift * 52}% - ${x * 18}px), calc(${lift * 35}% - ${y * 11}px), 0) scale(${1 + lift * 0.26})`;
        east.style.transform = `translate3d(calc(${lift * 56}% - ${x * 12}px), calc(${lift * 41}% - ${y * 8}px), 0) scale(${1 + lift * 0.14})`;

        // Keep sun/moon & location visible during the whole Day->Night reveal, fade out when entering #tower
        const ctrlFade = 1 - range(0.02, 0.28, d);
        show(coverControls, ctrlFade);
        show(placeMeta, ctrlFade);
        return;
      }

      const phase = range(-0.69, 0.86, d);
      const fadeIn = smooth(range(-0.32, -0.04, d));
      const fadeOut = smooth(range(0.16, 0.42, d));
      show(copy, fadeIn * (1 - fadeOut));
      copy.style.translate = `0 ${(1 - fadeIn) * 54 - 72 * fadeOut - 12 * d}px`;
      const pointer = `translate3d(${-x * 6}px, ${-y * 4}px, 0) `;

      if (scene === tower) {
        lens.style.transform = pointer + `translate3d(0, ${-6 * d}%, 0) scale(${1.15 + d * 0.13 + exit * 0.2})`;
        if (detail) detail.style.transform = `scale(${1 + phase * 0.12})`;
      } else if (scene === lobby) {
        lens.style.transform = pointer + `scale(${1.05 + phase * 0.12}) translate3d(0, ${d * -2.5}%, 0)`;
      } else if (scene === homes) {
        lens.style.transform = pointer + `translate3d(${d * 4}%, 0, 0) scale(${1.02 + (1 - phase) * 0.15 + exit * 0.1})`;
        if (detail) detail.style.transform = `scaleX(${1.17 - phase * 0.17})`;
      } else if (scene === penthouse) {
        lens.style.transform = pointer + `scale(${1.06 + phase * 0.11}) translate3d(${d * -2.2}%, 0, 0)`;
      } else if (scene === pool) {
        lens.style.transform = pointer + `scale(${1.02 + phase * 0.2})`;
        if (detail) detail.style.transform = `scaleX(${1.22 - 0.22 * phase})`;
      } else if (scene === lounge) {
        lens.style.transform = pointer + `scale(${1.04 + phase * 0.13}) translate3d(${d * 2.5}%, 0, 0)`;
      } else if (scene === finale) {
        const finish = range(-0.69, 0, d);
        lens.style.transform = pointer + `scale(${1.36 - 0.36 * finish})`;
        if (node.west) node.west.style.transform = `translate3d(${-26 * finish - x * 2}%, 0, 0)`;
      }
    });

    paintFlight(raw, sceneProgress, dayToNight);
    onward(raw, sceneProgress);
  }

  // ============== Scroll Engine ==============
  function readScroll() {
    const newTarget = clamp(scrollY / distance) * TOTAL_SPAN;
    if (skyOverride !== null && Math.abs(newTarget - target) > 0.04) {
      skyOverride = null; // Hand control right back to scroll when user scrolls
    }
    target = newTarget;
    invalidate();
  }
  function invalidate() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = 0;
    if (!animated) {
      active(Math.min(end, Math.max(0, Math.round(scrollY / scenes[0].offsetHeight))));
      return;
    }
    const dt = Math.min(60, now - last || 16);
    last = now;
    const lerp = (a, b, k) => Math.abs(b - a) < 0.00018 ? b : a + (b - a) * (1 - Math.exp(-dt / k));
    prevPosition = position;
    position = lerp(position, target, 68);
    velocity = (position - prevPosition) / Math.max(8, dt);
    pointers.x = lerp(pointers.x, pointerX, 180);
    pointers.y = lerp(pointers.y, pointerY, 180);
    paint(position);
    if (target !== position || pointers.x !== pointerX || pointers.y !== pointerY || Math.abs(velocity) > 0.0002) {
      invalidate();
    }
  }

  function measure() {
    distance = Math.max(1, root.scrollHeight - innerHeight);
    readScroll();
  }

  function moveRaw(rawTarget, immediate = false, onDone = null) {
    const to = clamp(rawTarget / TOTAL_SPAN) * distance;
    fly?.kill();
    skyOverride = null;
    if (immediate || !animated) {
      window.scrollTo(0, to);
      position = target = rawTarget;
      if (animated) paint(position);
      if (onDone) onDone();
      return;
    }
    const camera = { top: scrollY };
    fly = gsap.to(camera, {
      top: to,
      duration: Math.min(2.2, 0.72 + Math.abs(rawTarget - position) * 0.28),
      ease: "power2.inOut",
      onUpdate: () => window.scrollTo(0, camera.top),
      onComplete: () => { if (onDone) onDone(); }
    });
  }

  function move(index, immediate = false, keyboard = false) {
    if (index < 0) return;
    const focus = () => {
      if (!keyboard || $("dialog[open]")) return;
      const heading = $("h1, h2", scenes[index]);
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    };
    if (!animated) {
      window.scrollTo(0, scenes[index].offsetTop);
      active(index);
      focus();
      return;
    }
    moveRaw(sceneToRaw(index), immediate, focus);
  }

  function setup() {
    const initial = current < 0;
    const saved = initial ? findScene(location.hash) : current;
    fly?.kill();
    context?.revert();
    animated = !reduced();
    root.classList.toggle("motion", animated);
    current = -1;
    nodes.forEach(({ scene }) => {
      scene.inert = false;
      scene.classList.remove("offstage");
      scene.removeAttribute("style");
      $$("[style]", scene).forEach(el => el.removeAttribute("style"));
    });
    nodes.forEach(node => { node.visible = null; });
    measure();
    if (saved >= 0) move(saved, true);
    position = target;
    if (!animated) {
      active(Math.round(rawToScene(target)));
      return;
    }
    paint(position);
    if (initial && !position) {
      context = gsap.context(() => {
        const intro = gsap.timeline({ defaults: { ease: "power3.out" } });
        intro.from(".word b", { opacity: 0.05, yPercent: 14, duration: 1.05, stagger: 0.065 })
          .from(".word small", { opacity: 0, y: 8, duration: 0.85 }, 0.25)
          .from(".vapor img", { yPercent: 10, duration: 1.7 }, 0)
          .from(".flock path", { x: -14, y: 2, opacity: 0, duration: 1, stagger: 0.045 }, 0.1);
      }, stage);
    }
  }

  setup();
  motionQuery.addEventListener("change", setup);
  window.addEventListener("resize", measure);
  window.addEventListener("scroll", readScroll, { passive: true });
  window.addEventListener("hashchange", () => move(findScene(location.hash), true));
  ["touchstart", "wheel", "pointerdown"].forEach(type => {
    window.addEventListener(type, () => fly?.kill(), { passive: true });
  });
  window.addEventListener("pointermove", e => {
    if (!animated || !finePointer.matches || $("dialog[open]")) return;
    pointerX = (e.clientX / innerWidth - 0.5) * 2;
    pointerY = (e.clientY / innerHeight - 0.5) * 2;
    invalidate();
  }, { passive: true });
  document.addEventListener("pointerleave", () => { pointerX = pointerY = 0; invalidate(); });

  // Sun / Moon toggle: smoothly scrolls right to the Day or Night cover frame!
  skyButtons.forEach(button => button.addEventListener("click", () => {
    const wantNight = button.dataset.sky === "night";
    if (!animated) {
      cover.classList.toggle("night", wantNight);
      setSkyButtonsUI(wantNight);
      return;
    }
    if (position < COVER_HOLD + 0.15) {
      moveRaw(wantNight ? 0.62 : 0);
    } else {
      skyOverride = wantNight ? "night" : "day";
      paint(position);
    }
  }));

  // ============== 1. Enhanced 9-Photo Gallery with Thumbnails ==============
  const gallery = $("#gallery");
  const photos = $$(".slides img", gallery);
  const thumbsWrap = $("#gallery-thumbs");
  const galleryNote = $("#gallery-note");
  const galleryCounter = $("#gallery-counter");
  let selected = 0;

  if (thumbsWrap) {
    photos.forEach((photo, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-label", photo.alt);
      btn.setAttribute("aria-selected", String(idx === 0));
      const thumb = document.createElement("img");
      thumb.src = photo.src;
      thumb.alt = "";
      thumb.loading = "lazy";
      btn.appendChild(thumb);
      btn.addEventListener("click", () => slide(idx));
      thumbsWrap.appendChild(btn);
    });
  }
  const thumbBtns = thumbsWrap ? $$("button", thumbsWrap) : [];

  function slide(n) {
    selected = (n + photos.length) % photos.length;
    photos.forEach((photo, i) => { photo.hidden = selected !== i; });
    $(".caption p").textContent = photos[selected].alt;
    if (galleryNote) galleryNote.textContent = photos[selected].dataset.note || "";
    if (galleryCounter) galleryCounter.textContent = `${selected + 1} / ${photos.length}`;
    photos[(selected + 1) % photos.length].loading = "eager";
    thumbBtns.forEach((b, i) => {
      b.setAttribute("aria-selected", String(i === selected));
      if (i === selected) b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    });
    if (animated) {
      gsap.fromTo(photos[selected], { opacity: 0.4 }, { opacity: 1, duration: 0.35, overwrite: true, clearProps: "opacity" });
    }
  }
  $(".previous").onclick = () => slide(selected - 1);
  $(".following").onclick = () => slide(selected + 1);
  let startX = 0;
  $(".slides").addEventListener("touchstart", e => { startX = e.touches[0].clientX; }, { passive: true });
  $(".slides").addEventListener("touchend", e => {
    const delta = e.changedTouches[0].clientX - startX;
    if (Math.abs(delta) > 42) slide(selected + Math.sign(delta));
  });

  // ============== 2. Interactive Altitude Explorer ==============
  const ALT_STOPS = [
    { m: 0,   floor: "الطابق الأرضي", name: "البهو الملكي وخدمة الكونسيرج", desc: "نقطة البداية عبر مداخل خاصة للسكّان مع ممر مكيّف مباشر إلى دبي مول ونوافير وسط المدينة.", horizon: 6, temp: 0.0, time: 0 },
    { m: 152, floor: "الطابق 43",     name: "المسبح السماوي الأول",          desc: "مسبح داخلي وخارجي مع جاكوزي وصالات لياقة خاصة بالسكّان تطلّ مباشرة على أفق داون تاون.", horizon: 44, temp: -1.0, time: 18 },
    { m: 274, floor: "الطابق 76",     name: "نادي السكّان والمسبح العلوي",    desc: "أحد أعلى المسابح السكنية في العالم، مع مكتبة ولاونج هادئ للقاء الأهل والضيوف.", horizon: 59, temp: -1.8, time: 28 },
    { m: 442, floor: "الطابق 122",    name: "مطعم أتموسفير (At.mosphere)",   desc: "تجربة ضيافة معلّقة فوق المدينة بأكثر من أربعمئة متر وإطلالة بانورامية على الخليج.", horizon: 75, temp: -2.9, time: 45 },
    { m: 555, floor: "الطابق 148",    name: "منصة السماء (SKY Lounge)",      desc: "منصة مشاهدة مرتفعة تمنحك زاوية مفتوحة تمتد حتى خط الساحل الصحراوي وأفق دبي البعيد.", horizon: 84, temp: -3.6, time: 58 },
    { m: 828, floor: "القمة والهوائي", name: "ذروة برج خليفة",                desc: "أعلى نقطة معمارية شُيّدت على وجه الأرض، تتوّج التصميم اللولبي الثلاثي للبرج.", horizon: 102, temp: -5.4, time: 75 }
  ];
  let altUnit = "m";
  const altSlider = $("#alt-slider");
  const altHeightVal = $("#alt-height-val");
  const altFloorVal = $("#alt-floor-val");
  const altStageName = $("#alt-stage-name");
  const altStageDesc = $("#alt-stage-desc");
  const altHorizon = $("#alt-horizon");
  const altTemp = $("#alt-temp");
  const altElevator = $("#alt-elevator");
  const altStopsWrap = $("#alt-stops");
  const altClipRect = $("#alt-clip-rect");
  const altBeam = $("#alt-beam");
  const altDot = $("#alt-dot");

  function renderAltStops(activeMeters) {
    if (!altStopsWrap) return;
    altStopsWrap.innerHTML = "";
    let nearest = ALT_STOPS[0];
    ALT_STOPS.forEach(st => {
      if (Math.abs(st.m - activeMeters) < Math.abs(nearest.m - activeMeters)) nearest = st;
    });
    ALT_STOPS.forEach(st => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(st === nearest));
      const labelM = altUnit === "m" ? `${st.m} م` : `${Math.round(st.m * 3.28084)} قدم`;
      btn.innerHTML = `<strong><bdi>${labelM}</bdi></strong><span>${st.floor}</span>`;
      btn.addEventListener("click", () => {
        altSlider.value = st.m;
        updateAltitude(st.m);
      });
      altStopsWrap.appendChild(btn);
    });
  }

  function updateAltitude(meters) {
    const m = clamp(Number(meters), 0, 828);
    const estFloor = Math.min(163, Math.round((m / 828) * 163));
    const horizonKm = Math.max(6, Math.round(3.57 * Math.sqrt(Math.max(3, m))));
    const tempDelta = (-0.0065 * m).toFixed(1);
    const elevSec = Math.round((m / 828) * 75);

    let stop = ALT_STOPS[0];
    for (const s of ALT_STOPS) {
      if (m >= s.m - 30) stop = s;
    }

    if (altHeightVal) {
      altHeightVal.innerHTML = altUnit === "m"
        ? `<bdi>${Math.round(m)} م</bdi>`
        : `<bdi>${Math.round(m * 3.28084).toLocaleString("en-US")} قدم</bdi>`;
    }
    if (altFloorVal) altFloorVal.textContent = estFloor === 0 ? "الطابق الأرضي" : `الطابق ${estFloor} تقريباً`;
    if (altStageName) altStageName.textContent = stop.name;
    if (altStageDesc) altStageDesc.textContent = stop.desc;
    if (altHorizon) altHorizon.innerHTML = `<bdi>${horizonKm} كم</bdi>`;
    if (altTemp) altTemp.innerHTML = `<bdi>${tempDelta}°م</bdi>`;
    if (altElevator) altElevator.innerHTML = `<bdi>${elevSec} ث</bdi>`;

    // Update SVG illumination beam
    const y = lerpNum(405, 10, m / 828);
    if (altClipRect) {
      altClipRect.setAttribute("y", y.toFixed(1));
      altClipRect.setAttribute("height", (415 - y).toFixed(1));
    }
    if (altBeam) {
      altBeam.setAttribute("y1", y.toFixed(1));
      altBeam.setAttribute("y2", y.toFixed(1));
    }
    if (altDot) altDot.setAttribute("cy", y.toFixed(1));
    renderAltStops(m);
  }
  if (altSlider) {
    altSlider.addEventListener("input", () => updateAltitude(altSlider.value));
    $$("[data-alt-unit]").forEach(btn => btn.addEventListener("click", () => {
      altUnit = btn.dataset.altUnit;
      $$("[data-alt-unit]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
      updateAltitude(altSlider.value);
    }));
    updateAltitude(altSlider.value);
  }

  // ============== 3. Residences & CAD Floor Plans Explorer ==============
  const RATES = { AED: 1, USD: 0.2723, SAR: 1.021 };
  const CURRENCY_LABELS = { AED: "درهم", USD: "دولار", SAR: "ريال" };
  let areaUnit = "sqm";
  let currency = "AED";
  let unitFilter = "all";
  let compareIds = [];

  const UNITS = [
    {
      id: "studio", type: "studio", title: "استوديو تنفيذي", optionLabel: "استوديو",
      areaSqm: 54, beds: "استوديو", baths: 1, floors: "19 – 41", view: "وسط المدينة والنافورة",
      priceAED: 2200000,
      svg: `<svg viewBox="0 0 180 110"><rect x="14" y="14" width="152" height="82" rx="2"/><line x1="112" y1="14" x2="112" y2="96" stroke-dasharray="3 3"/><line x1="112" y1="62" x2="166" y2="62"/><rect x="26" y="24" width="48" height="34"/><rect x="122" y="22" width="32" height="28"/><text x="64" y="80" fill="#f4c578" font-size="8" stroke="none">معيشة / نوم</text><text x="122" y="83" fill="#cedae5" font-size="7" stroke="none">حمّام</text></svg>`
    },
    {
      id: "1br", type: "1br", title: "شقّة غرفة نوم واحدة", optionLabel: "غرفة نوم واحدة",
      areaSqm: 86, beds: "1 غرفة", baths: 1.5, floors: "20 – 75", view: "نافورة دبي",
      priceAED: 3400000,
      svg: `<svg viewBox="0 0 180 110"><rect x="12" y="12" width="156" height="86" rx="2"/><line x1="92" y1="12" x2="92" y2="98"/><line x1="92" y1="60" x2="168" y2="60"/><rect x="22" y="24" width="56" height="36"/><rect x="104" y="22" width="48" height="28"/><text x="36" y="80" fill="#f4c578" font-size="8" stroke="none">غرفة معيشة</text><text x="106" y="82" fill="#cedae5" font-size="7" stroke="none">مطبخ</text></svg>`
    },
    {
      id: "2br", type: "2br", title: "شقّة غرفتَي نوم", optionLabel: "غرفتا نوم",
      areaSqm: 152, beds: "2 غرف", baths: 2.5, floors: "44 – 88", view: "نافورة دبي والخليج",
      priceAED: 5800000,
      svg: `<svg viewBox="0 0 180 110"><rect x="10" y="12" width="160" height="86" rx="2"/><line x1="70" y1="12" x2="70" y2="98"/><line x1="124" y1="12" x2="124" y2="98"/><line x1="70" y1="66" x2="124" y2="66"/><rect x="20" y="22" width="38" height="26"/><rect x="134" y="22" width="26" height="26"/><rect x="134" y="60" width="26" height="26"/><text x="20" y="82" fill="#f4c578" font-size="7.5" stroke="none">ماستر</text><text x="80" y="42" fill="#f4c578" font-size="8" stroke="none">صالة</text><text x="80" y="85" fill="#cedae5" font-size="7" stroke="none">طعام</text></svg>`
    },
    {
      id: "3br", type: "3br", title: "شقّة ثلاث غرف نوم", optionLabel: "ثلاث غرف نوم",
      areaSqm: 238, beds: "3 غرف", baths: 3.5, floors: "77 – 106", view: "بانوراما 270°",
      priceAED: 9500000,
      svg: `<svg viewBox="0 0 180 110"><path d="M12 28 L90 10 L168 28 L168 96 L12 96 Z"/><line x1="60" y1="17" x2="60" y2="96"/><line x1="120" y1="17" x2="120" y2="96"/><line x1="60" y1="64" x2="120" y2="64"/><text x="22" y="62" fill="#f4c578" font-size="7.5" stroke="none">جناح</text><text x="76" y="44" fill="#f4c578" font-size="8" stroke="none">معيشة</text><text x="130" y="50" fill="#cedae5" font-size="7" stroke="none">غرفتان</text><text x="74" y="84" fill="#cedae5" font-size="7" stroke="none">مطبخ</text></svg>`
    },
    {
      id: "4br", type: "4br", title: "شقّة عائلية 4 غرف", optionLabel: "أربع غرف نوم",
      areaSqm: 345, beds: "4 غرف", baths: 4.5, floors: "82 – 108", view: "إطلالة كاملة 360°",
      priceAED: 16500000,
      svg: `<svg viewBox="0 0 180 110"><rect x="10" y="10" width="160" height="90" rx="2"/><line x1="56" y1="10" x2="56" y2="100"/><line x1="124" y1="10" x2="124" y2="100"/><line x1="10" y1="55" x2="56" y2="55"/><line x1="124" y1="55" x2="170" y2="55"/><line x1="56" y1="70" x2="124" y2="70"/><text x="18" y="36" fill="#cedae5" font-size="7" stroke="none">غرفة 1</text><text x="18" y="80" fill="#cedae5" font-size="7" stroke="none">غرفة 2</text><text x="72" y="44" fill="#f4c578" font-size="8.5" stroke="none">بهو المعيشة</text><text x="134" y="36" fill="#f4c578" font-size="7" stroke="none">ماستر</text><text x="134" y="80" fill="#cedae5" font-size="7" stroke="none">غرفة 4</text></svg>`
    },
    {
      id: "penthouse", type: "penthouse", title: "جناح بنتهاوس سماوي", optionLabel: "جناح بنتهاوس",
      areaSqm: 518, beds: "4+ غرف", baths: 6, floors: "100 – 108", view: "سحاب دبي والخليج",
      priceAED: 38000000,
      svg: `<svg viewBox="0 0 180 110"><path d="M12 55 L50 10 L130 10 L168 55 L130 100 L50 100 Z"/><path d="M36 55 L60 28 L120 28 L144 55 L120 82 L60 82 Z" stroke-dasharray="3 3"/><text x="64" y="54" fill="#f4c578" font-size="8.5" stroke="none">صالة سماوية</text><text x="68" y="68" fill="#cedae5" font-size="7" stroke="none">شرفة خاصة</text></svg>`
    }
  ];

  function fmtMoney(aed, curr = currency) {
    const val = Math.round(aed * RATES[curr]);
    return `${val.toLocaleString("en-US")} ${CURRENCY_LABELS[curr]}`;
  }
  function fmtArea(sqm) {
    if (areaUnit === "sqm") return `${sqm} م²`;
    return `${Math.round(sqm * 10.7639).toLocaleString("en-US")} قدم²`;
  }

  function updateFavBadges() {
    const favCount = favorites.size;
    const favTab = $("#fav-tab-count");
    if (favTab) favTab.textContent = favCount ? `(${favCount})` : "";
    const savedCount = $("#saved-count");
    const total = bookings.length + favCount;
    if (savedCount) savedCount.textContent = total ? `(${total})` : "";
    const menuSummary = $("#menu-saved-summary");
    if (menuSummary) menuSummary.textContent = favCount ? `${favCount} مفضّلة` : "";
  }

  function toggleFav(id) {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    writeJSON(STORE_FAVS, Array.from(favorites));
    updateFavBadges();
    renderUnits();
    renderSavedLists();
  }

  function toggleCompare(id) {
    const idx = compareIds.indexOf(id);
    if (idx >= 0) compareIds.splice(idx, 1);
    else if (compareIds.length < 2) compareIds.push(id);
    else { compareIds.shift(); compareIds.push(id); }
    renderUnits();
    renderCompareBar();
  }

  function renderCompareBar() {
    const bar = $("#compare-bar");
    const txt = $("#compare-bar-text");
    const btn = $("#open-compare-btn");
    const panel = $("#compare-panel");
    if (!bar) return;
    if (compareIds.length === 0) {
      bar.hidden = true;
      panel.hidden = true;
      return;
    }
    bar.hidden = false;
    if (compareIds.length === 1) {
      const u = UNITS.find(x => x.id === compareIds[0]);
      txt.textContent = `تم اختيار: ${u.title} — اختر وحدة ثانية للمقارنة`;
      btn.disabled = true;
      panel.hidden = true;
    } else {
      const u1 = UNITS.find(x => x.id === compareIds[0]);
      const u2 = UNITS.find(x => x.id === compareIds[1]);
      txt.textContent = `مقارنة: ${u1.title} × ${u2.title}`;
      btn.disabled = false;
    }
  }

  function showCompareTable() {
    if (compareIds.length < 2) return;
    const [a, b] = compareIds.map(id => UNITS.find(x => x.id === id));
    const table = $("#compare-table");
    const rows = [
      ["الوحدة", a.title, b.title, true],
      ["المساحة", fmtArea(a.areaSqm), fmtArea(b.areaSqm)],
      ["الغرف", a.beds, b.beds],
      ["الحمّامات", String(a.baths), String(b.baths)],
      ["الطوابق", a.floors, b.floors],
      ["الإطلالة", a.view, b.view],
      ["السعر التقديري", fmtMoney(a.priceAED), fmtMoney(b.priceAED)]
    ];
    table.innerHTML = rows.map(([lbl, va, vb, isHead]) => `
      <div class="row-lbl">${isHead ? "" : lbl}</div>
      <div class="${isHead ? "col-head" : ""}">${va}</div>
      <div class="${isHead ? "col-head" : ""}">${vb}</div>
    `).join("");
    $("#compare-panel").hidden = false;
    $("#compare-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function renderUnits() {
    const grid = $("#units-grid");
    if (!grid) return;
    const list = UNITS.filter(u => {
      if (unitFilter === "all") return true;
      if (unitFilter === "favorites") return favorites.has(u.id);
      return u.type === unitFilter;
    });
    if (!list.length) {
      grid.innerHTML = `<p class="empty-msg">لا توجد وحدات مفضّلة بعد. اضغط على أيقونة القلب لحفظ أي مسكن.</p>`;
      return;
    }
    grid.innerHTML = list.map(u => {
      const isFav = favorites.has(u.id);
      const isCmp = compareIds.includes(u.id);
      return `
        <article class="unit-card">
          <div class="unit-card-head">
            <div>
              <h3>${u.title}</h3>
              <small>${u.view}</small>
            </div>
            <div class="unit-card-icons">
              <button type="button" class="icon-btn ${isCmp ? "cmp-active" : ""}" data-cmp="${u.id}" aria-label="قارن ${u.title}" title="أضف للمقارنة">
                <svg><use href="#compare"/></svg>
              </button>
              <button type="button" class="icon-btn ${isFav ? "active" : ""}" data-fav="${u.id}" aria-label="احفظ ${u.title} في المفضلة" title="حفظ في المفضّلة">
                <svg><use href="#heart"/></svg>
              </button>
            </div>
          </div>
          <div class="blueprint">${u.svg}</div>
          <div class="unit-meta">
            <div><span>المساحة</span><strong><bdi>${fmtArea(u.areaSqm)}</bdi></strong></div>
            <div><span>الغرف / الحمّامات</span><strong><bdi>${u.beds} · ${u.baths}</bdi></strong></div>
            <div><span>الطوابق النموذجية</span><strong><bdi>${u.floors}</bdi></strong></div>
            <div><span>الارتفاع الداخلي</span><strong><bdi>3.6 م</bdi></strong></div>
          </div>
          <div class="unit-foot">
            <div class="unit-price">
              <small>ابتداءً من</small>
              <strong><bdi>${fmtMoney(u.priceAED)}</bdi></strong>
            </div>
            <button type="button" class="pill" data-book-unit="${u.optionLabel}">احجز معاينة</button>
          </div>
        </article>
      `;
    }).join("");

    $$("[data-fav]", grid).forEach(b => b.addEventListener("click", () => toggleFav(b.dataset.fav)));
    $$("[data-cmp]", grid).forEach(b => b.addEventListener("click", () => toggleCompare(b.dataset.cmp)));
    $$("[data-book-unit]", grid).forEach(b => b.addEventListener("click", () => {
      openContactWithUnit(b.dataset.bookUnit, "");
    }));
  }

  $$("[data-area-unit]").forEach(btn => btn.addEventListener("click", () => {
    areaUnit = btn.dataset.areaUnit;
    $$("[data-area-unit]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    renderUnits();
    if (!$("#compare-panel").hidden) showCompareTable();
  }));
  $$("[data-currency]").forEach(btn => btn.addEventListener("click", () => {
    currency = btn.dataset.currency;
    $$("[data-currency]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    renderUnits();
    if (!$("#compare-panel").hidden) showCompareTable();
  }));
  $$("[data-filter]").forEach(btn => btn.addEventListener("click", () => {
    unitFilter = btn.dataset.filter;
    $$("[data-filter]").forEach(b => b.setAttribute("aria-selected", String(b === btn)));
    renderUnits();
  }));
  $("#open-compare-btn")?.addEventListener("click", showCompareTable);
  $("#clear-compare-btn")?.addEventListener("click", () => { compareIds = []; renderUnits(); renderCompareBar(); });
  $("#close-compare-btn")?.addEventListener("click", () => { $("#compare-panel").hidden = true; });
  renderUnits();

  // ============== 4. Mortgage & 60/40 Payment Plan Calculator ==============
  let calcCurr = "AED";
  let calcMode = "mortgage";
  const calcPreset = $("#calc-preset");
  const calcPrice = $("#calc-price");
  const calcDown = $("#calc-down");
  const calcYears = $("#calc-years");
  const calcRate = $("#calc-rate");

  function updateCalculator() {
    if (!calcPrice) return;
    const priceAED = Number(calcPrice.value);
    const downPct = Number(calcDown.value);
    const years = Number(calcYears.value);
    const rate = Number(calcRate.value);
    const downAED = priceAED * (downPct / 100);
    const loanAED = priceAED - downAED;

    $("#calc-price-lbl").textContent = fmtMoney(priceAED, calcCurr);
    $("#calc-down-lbl").textContent = `${downPct}% — ${fmtMoney(downAED, calcCurr)}`;
    $("#calc-years-lbl").textContent = `${years} سنة`;
    $("#calc-rate-lbl").textContent = `${rate.toFixed(1)}%`;

    const isMortgage = calcMode === "mortgage";
    $("#mortgage-fields").hidden = !isMortgage;
    $("#leg-int-wrap").hidden = !isMortgage;

    if (isMortgage) {
      const r = (rate / 100) / 12;
      const n = years * 12;
      const monthlyAED = r > 0 ? loanAED * (r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : loanAED / n;
      const totalPaidAED = monthlyAED * n + downAED;
      const interestAED = Math.max(0, totalPaidAED - priceAED);

      $("#calc-main-label").textContent = "القسط الشهري التقديري";
      $("#calc-monthly-val").textContent = fmtMoney(monthlyAED, calcCurr);
      $("#leg-down").textContent = fmtMoney(downAED, calcCurr);
      $("#leg-prin").textContent = fmtMoney(loanAED, calcCurr);
      $("#leg-int").textContent = fmtMoney(interestAED, calcCurr);

      $("#bar-down").style.width = `${(downAED / totalPaidAED) * 100}%`;
      $("#bar-principal").style.width = `${(loanAED / totalPaidAED) * 100}%`;
      $("#bar-interest").style.width = `${(interestAED / totalPaidAED) * 100}%`;

      $("#calc-breakdown").innerHTML = `
        <div><span>مبلغ التمويل البنكي</span><strong><bdi>${fmtMoney(loanAED, calcCurr)}</bdi></strong></div>
        <div><span>إجمالي الأقساط (${n} شهراً)</span><strong><bdi>${fmtMoney(monthlyAED * n, calcCurr)}</bdi></strong></div>
        <div><span>الإجمالي الكلي شامل الدفعة الأولى</span><strong><bdi>${fmtMoney(totalPaidAED, calcCurr)}</bdi></strong></div>
      `;
    } else {
      const constructionAED = priceAED * 0.60;
      const handoverAED = priceAED * 0.40;
      const instCount = 12; // quarterly over 3 years
      const quarterlyAED = Math.max(0, constructionAED - downAED) / instCount;

      $("#calc-main-label").textContent = "الدفعة الربع سنوية (خطة 60/40)";
      $("#calc-monthly-val").textContent = fmtMoney(quarterlyAED, calcCurr);
      $("#leg-down").textContent = fmtMoney(downAED, calcCurr);
      $("#leg-prin").textContent = fmtMoney(handoverAED, calcCurr);

      $("#bar-down").style.width = `${(downAED / priceAED) * 100}%`;
      $("#bar-principal").style.width = `${(1 - downAED / priceAED) * 100}%`;
      $("#bar-interest").style.width = "0%";

      $("#calc-breakdown").innerHTML = `
        <div><span>خلال التنفيذ (60%)</span><strong><bdi>${fmtMoney(constructionAED, calcCurr)}</bdi></strong></div>
        <div><span>عند التسليم (40%)</span><strong><bdi>${fmtMoney(handoverAED, calcCurr)}</bdi></strong></div>
        <div><span>أقساط ربع سنوية متبقية (12 دفعة)</span><strong><bdi>${fmtMoney(quarterlyAED, calcCurr)}</bdi></strong></div>
      `;
    }
  }
  if (calcPreset) {
    calcPreset.addEventListener("change", () => {
      calcPrice.value = calcPreset.value;
      updateCalculator();
    });
  }
  [calcPrice, calcDown, calcYears, calcRate].forEach(el => el?.addEventListener("input", updateCalculator));
  $$("[data-calc-currency]").forEach(btn => btn.addEventListener("click", () => {
    calcCurr = btn.dataset.calcCurrency;
    $$("[data-calc-currency]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    updateCalculator();
  }));
  $$("[data-calc-mode]").forEach(btn => btn.addEventListener("click", () => {
    calcMode = btn.dataset.calcMode;
    $$("[data-calc-mode]").forEach(b => b.setAttribute("aria-selected", String(b === btn)));
    updateCalculator();
  }));
  $("#calc-enquire-btn")?.addEventListener("click", () => {
    const label = calcMode === "mortgage" ? "تمويل عقاري" : "خطة 60/40";
    openContactWithUnit(null, `${label} — ${fmtMoney(Number(calcPrice.value), calcCurr)}`);
  });
  updateCalculator();

  // ============== 5. Interactive Downtown Dubai Map ==============
  const LANDMARKS = [
    { id: "mall",    name: "دبي مول",               desc: "مربوط مباشرة بممر داخلي مكيّف", x: 325, y: 158, drive: "4 د",  walk: "2 د",  km: "0.3 كم", q: "The+Dubai+Mall" },
    { id: "fountain",name: "نافورة دبي الراقصة",    desc: "واجهة بحيرة برج خليفة الجنوبية", x: 268, y: 205, drive: "3 د",  walk: "3 د",  km: "0.4 كم", q: "The+Dubai+Fountain" },
    { id: "opera",   name: "دبي أوبرا",             desc: "الفنون الحية في بوليفارد محمد بن راشد", x: 185, y: 188, drive: "4 د",  walk: "5 د",  km: "0.5 كم", q: "Dubai+Opera" },
    { id: "difc",    name: "مركز دبي المالي العالمي", desc: "قلب الأعمال والمطاعم الراقية", x: 350, y: 84,  drive: "8 د",  walk: "26 د", km: "3.1 كم", q: "DIFC+Dubai" },
    { id: "szr",     name: "شارع الشيخ زايد",       desc: "الشريان الرئيسي لدبي",          x: 135, y: 92,  drive: "6 د",  walk: "18 د", km: "1.9 كم", q: "Sheikh+Zayed+Road+Dubai" },
    { id: "dxb",     name: "مطار دبي الدولي (DXB)", desc: "بوابة السفر وطيران الإمارات",    x: 446, y: 60,  drive: "15 د", walk: "—",    km: "14 كم",  q: "Dubai+International+Airport" }
  ];
  let travelMode = "drive";
  let selectedLandmark = "mall";

  function renderLocationMap() {
    const pinsG = $("#map-pins");
    const listEl = $("#landmarks-list");
    if (!pinsG || !listEl) return;

    pinsG.innerHTML = LANDMARKS.map(lm => {
      const act = lm.id === selectedLandmark ? "active" : "";
      return `
        <g class="map-pin ${act}" data-lm="${lm.id}" transform="translate(${lm.x},${lm.y})" role="button" tabindex="0" aria-label="${lm.name}">
          <circle class="outer" r="11"/>
          <circle class="core" r="4"/>
          <text y="-15" text-anchor="middle" fill="${lm.id === selectedLandmark ? "#f4c578" : "#cedae5"}" font-size="10.5">${lm.name}</text>
        </g>
      `;
    }).join("");

    listEl.innerHTML = LANDMARKS.map(lm => `
      <button type="button" class="landmark-btn" data-lm="${lm.id}" aria-pressed="${lm.id === selectedLandmark}">
        <div>
          <strong>${lm.name}</strong>
          <small>${lm.desc} · ${lm.km}</small>
        </div>
        <div class="lm-time">
          <div><bdi>${travelMode === "drive" ? lm.drive : lm.walk}</bdi></div>
          <a href="https://www.google.com/maps/search/?api=1&query=${lm.q}" target="_blank" rel="noopener">الخريطة</a>
        </div>
      </button>
    `).join("");

    $$("[data-lm]").forEach(el => {
      const selectIt = (e) => {
        if (e.target.tagName === "A") return;
        selectedLandmark = el.dataset.lm;
        renderLocationMap();
      };
      el.addEventListener("click", selectIt);
      el.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectIt(e); }
      });
    });
  }
  $$("[data-travel]").forEach(btn => btn.addEventListener("click", () => {
    travelMode = btn.dataset.travel;
    $$("[data-travel]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    renderLocationMap();
  }));
  renderLocationMap();

  // ============== 6. Booking Form & Saved Requests (localStorage) ==============
  const bookingForm = $("#booking-form");
  const bookingSuccess = $("#booking-success");
  const bfError = $("#bf-error");

  function setContactTab(tab) {
    $$("[data-contact-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.contactTab === tab)));
    $$("[data-contact-panel]").forEach(p => { p.hidden = p.dataset.contactPanel !== tab; });
    if (tab === "saved") renderSavedLists();
  }
  $$("[data-contact-tab]").forEach(b => b.addEventListener("click", () => setContactTab(b.dataset.contactTab)));

  function renderSavedLists() {
    const bList = $("#saved-bookings-list");
    const fList = $("#saved-favs-list");
    if (bList) {
      if (!bookings.length) {
        bList.innerHTML = `<p class="empty-msg">لا توجد طلبات معاينة محفوظة حالياً.</p>`;
      } else {
        bList.innerHTML = bookings.map((b, i) => `
          <div class="saved-item">
            <div>
              <strong>${b.name} — ${b.unit}</strong>
              <small>${b.mode}${b.date ? " · " + b.date : ""} · مرجع <bdi>${b.ref}</bdi></small>
              ${b.note ? `<small>${b.note}</small>` : ""}
            </div>
            <button type="button" data-del-booking="${i}" aria-label="حذف الطلب"><svg><use href="#trash"/></svg></button>
          </div>
        `).join("");
        $$("[data-del-booking]", bList).forEach(btn => btn.addEventListener("click", () => {
          bookings.splice(Number(btn.dataset.delBooking), 1);
          writeJSON(STORE_BOOKINGS, bookings);
          updateFavBadges();
          renderSavedLists();
        }));
      }
    }
    if (fList) {
      const favUnits = UNITS.filter(u => favorites.has(u.id));
      if (!favUnits.length) {
        fList.innerHTML = `<p class="empty-msg">لم تضف وحدات إلى المفضّلة بعد.</p>`;
      } else {
        fList.innerHTML = favUnits.map(u => `
          <div class="saved-item">
            <div>
              <strong>${u.title}</strong>
              <small><bdi>${fmtArea(u.areaSqm)} · ${fmtMoney(u.priceAED)}</bdi></small>
            </div>
            <button type="button" data-rm-fav="${u.id}" aria-label="إزالة من المفضّلة"><svg><use href="#close"/></svg></button>
          </div>
        `).join("");
        $$("[data-rm-fav]", fList).forEach(btn => btn.addEventListener("click", () => toggleFav(btn.dataset.rmFav)));
      }
    }
  }

  function openContactWithUnit(unitLabel, noteText) {
    $("dialog[open]")?.close();
    setContactTab("form");
    if (bookingForm) bookingForm.hidden = false;
    if (bookingSuccess) bookingSuccess.hidden = true;
    if (unitLabel) $("#bf-unit").value = unitLabel;
    if (noteText) $("#bf-note").value = noteText;
    $("#contact").showModal();
  }

  if (bookingForm) {
    // Set default preferred date to tomorrow
    const dateInput = $("#bf-date");
    if (dateInput && !dateInput.value) {
      const tmr = new Date(Date.now() + 86400000);
      dateInput.value = tmr.toISOString().split("T")[0];
    }
    bookingForm.addEventListener("submit", e => {
      e.preventDefault();
      const name = $("#bf-name").value.trim();
      const phone = $("#bf-phone").value.trim();
      const email = $("#bf-email").value.trim();
      const unit = $("#bf-unit").value;
      const mode = $("#bf-mode").value;
      const date = $("#bf-date").value;
      const note = $("#bf-note").value.trim();

      if (name.length < 2) {
        bfError.textContent = "يرجى إدخال الاسم الكامل بشكل صحيح.";
        bfError.hidden = false; return;
      }
      if (!/^[+\d][\d\s\-()]{6,}$/.test(phone)) {
        bfError.textContent = "يرجى إدخال رقم هاتف صحيح مع رمز الدولة.";
        bfError.hidden = false; return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        bfError.textContent = "يرجى إدخال بريد إلكتروني صحيح.";
        bfError.hidden = false; return;
      }
      bfError.hidden = true;

      const ref = "BK-" + String(Date.now()).slice(-5);
      bookings.unshift({ ref, name, phone, email, unit, mode, date, note });
      writeJSON(STORE_BOOKINGS, bookings);
      updateFavBadges();

      bookingForm.hidden = true;
      bookingSuccess.hidden = false;
      $("#booking-ref-text").innerHTML = `مرجع الطلب: <strong><bdi>${ref}</bdi></strong> — ${unit} (${mode}${date ? "، " + date : ""}).`;
      bookingForm.reset();
    });
  }
  $("#new-booking-btn")?.addEventListener("click", () => {
    bookingForm.hidden = false;
    bookingSuccess.hidden = true;
  });
  updateFavBadges();
  renderSavedLists();

  // ============== Shared Dialog & Keyboard Handling ==============
  $$(".dismiss").forEach(button => {
    button.onclick = () => button.closest("dialog").close();
  });
  $$("dialog").forEach(d => d.addEventListener("click", event => {
    if (event.target === d) d.close();
  }));
  $$("[data-open]").forEach(button => button.addEventListener("click", () => {
    $("dialog[open]")?.close();
    const modal = document.getElementById(button.dataset.open);
    if (!modal) return;
    if (modal === gallery) slide(Number(button.dataset.slide || 0));
    if (modal.id === "contact") {
      setContactTab("form");
      if (bookingForm) bookingForm.hidden = false;
      if (bookingSuccess) bookingSuccess.hidden = true;
    }
    if (modal.id === "units") {
      renderUnits();
      renderCompareBar();
    }
    modal.showModal();
  }));
  $$('a[href^="#"]').forEach(link => link.addEventListener("click", event => {
    const index = findScene(link.hash);
    if (index < 0) return;
    event.preventDefault();
    $("dialog[open]")?.close();
    move(index, false, event.detail === 0);
  }));

  document.addEventListener("keydown", e => {
    if (gallery.open && ["ArrowRight", "ArrowLeft"].includes(e.key)) {
      slide(selected + (e.key === "ArrowLeft" ? 1 : -1));
      return;
    }
    if ($("dialog[open]") || !animated || e.altKey || e.ctrlKey || e.metaKey) return;
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key)) {
      fly?.kill();
    }
    if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      move(Math.max(0, Math.min(end, current + (e.key === "PageDown" ? 1 : -1))), false, true);
    }
  });
})();
