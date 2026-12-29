(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const root = document.documentElement;
  const scenes = $$(".scene");
  const links = $$(".rail a, #menu nav a");
  const end = scenes.length - 1;
  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const reduced = () => motionQuery.matches || !window.gsap;
  const next = $(".next");
  const rail = $(".rail");
  const stage = $(".stage");
  const [cover, tower, homes, pool, finale] = scenes;
  const clamp = x => Math.max(0, Math.min(1, x));
  const range = (a, b, v) => clamp((v - a) / (b - a));
  const smooth = x => x * x * (3 - 2 * x);
  const pointers = { x: 0, y: 0 };
  let current = -1, frame = 0, distance = 0, animated, context, fly;
  let position = 0, target = 0, last = 0;
  let pointerX = 0, pointerY = 0;

  const nodes = scenes.map(scene => ({
    scene, copy: $(".copy", scene),
    lens: $(".lens", scene), detail: $(".detail", scene),
    west: $(".west",scene), visible: null
  }));
  const sky = $(".plate"), peak = $(".tower"), birds = $(".flock");
  const words = $("h1"), east = $(".east"), west = $(".west");
  const caption = $("span",next);
  const labels = ["اكتشف البرج", "المساكن", "المرافق", "الاستفسار", "العودة للبداية"];
  let nextIndex = -1;
  const background = $(".backdrop");
  const dayControl = $(".sun-control"), locationLink = $(".place");
  const skyButtons = $$("[data-sky]");

  function findScene(hash) {
    return scenes.findIndex(section => "#" + section.id === hash);
  }
  function active(index) {
    if (current === index) return;
    current = index;
    links.forEach(link => {
      if (link.hash === "#" + scenes[index].id) link.setAttribute("aria-current","location");
      else link.removeAttribute("aria-current");
    });
    if (!animated) return;
    scenes.forEach((s,i) => { s.inert = i !== index; });
    rail.style.visibility = index ? "visible" : "hidden";
  }
  function onward(progress) {
    // A visitor who pauses halfway through a transition can still complete it.
    const index = Math.min(end, Math.floor(progress + .23));
    if (nextIndex !== index) {
      nextIndex = index;
      next.href = "#" + scenes[(index + 1) % scenes.length].id;
      next.classList.toggle("ascending", index === end);
      next.setAttribute("aria-label", labels[index]);
      caption.textContent = labels[index];
    }
    const between = Math.abs(progress - Math.round(progress));
    caption.style.opacity = 1 - smooth(range(.12,.23,between));
  }

  // Each panel is a single opaque photo. The moving silhouette follows the tower's setbacks.
  function skyline(t, fromAbove) {
    const heights = [.24, .17, .10, 0, .06, .14, .21];
    const path = [fromAbove ? "0 0" : "0 100%"];
    heights.forEach((lag, i) => {
      let h = smooth(range(lag, lag + .76, t));
      let y = ((fromAbove ? h : 1 - h) * 100).toFixed(3) + "%";
      path.push((i * 100 / 7) + "% " + y, ((i + 1) * 100 / 7) + "% " + y);
    });
    path.push(fromAbove ? "100% 0" : "100% 100%");
    return "polygon(" + path.join(",") + ")";
  }
  function clip(index, t) {
    if (!index || t >= 1) return "none";
    if (index === 1 || index === 4) return skyline(t, index === 4);
    const gap = (1 - smooth(t)) * 100;
    return index === 2 ? "inset(0 " + gap / 2 + "%)" : "inset(0 0 0 " + gap + "%)";
  }

  function show(el, fraction) {
    el.style.opacity = fraction;
    el.style.visibility = fraction > .01 ? "visible" : "hidden";
  }

  // Local time is zero at the reading position of every scene. Layers share a
  // camera but approach it at different rates, with no separate playback clock.
  function paint(progress) {
    const x = pointers.x, y = pointers.y;
    active(Math.min(end, Math.floor(progress + .42)));
    nodes.forEach((node, i) => {
      const d = progress - i;
      const enter = range(-.69, -.14, d);
      const exit = range(.31,.86,d);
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
        const zoom = range(0, .86, d);
        const lift = zoom * (1.5 - .5 * zoom);
        sky.style.transform = "translate3d(calc(-50% + " + (x * 4) + "px)," + (y * 3) + "px,0)";
        background.style.transform = "scale(" + (1.012 + zoom * .18) + ")";
        peak.style.transform = "scale(" + (1.012 + lift * 1.28) + ")";
        words.style.transform = "translate3d(" + (-6 * x) + "px," + (-d * 36) + "%,0) scale(" + (1 + d * .38) + ")";
        show(words, 1 - smooth(range(.03,.37,d)));
        birds.style.transform = "translate3d(" + (-d * 165 - x * 8) + "%," + (d * -98 - y * 6) + "%,0)";
        west.style.transform = "translate3d(calc(" + (-lift * 52) + "% - " + x * 18 + "px),calc(" + lift * 35 + "% - " + y * 11 + "px),0) scale(" + (1 + lift * .26) + ")";
        east.style.transform = "translate3d(calc(" + (lift * 56) + "% - " + x * 12 + "px),calc(" + lift * 41 + "% - " + y * 8 + "px),0) scale(" + (1 + lift * .14) + ")";
        show(dayControl, 1 - range(.02, .3, d));
        show(locationLink, 1 - range(.02, .3, d));
        return;
      }

      const phase = range(-.69,.86,d);
      const fadeIn = smooth(range(-.32,-.04,d));
      const fadeOut = smooth(range(.16,.42,d));
      show(copy, fadeIn * (1-fadeOut));
      copy.style.translate = "0 " + ((1 - fadeIn) * 56 - 76 * fadeOut - 12 * d) + "px";
      const pointer = "translate3d(" + (-x * 6) + "px," + (-y * 4) + "px,0) ";
      if (scene === tower) {
        lens.style.transform = pointer + "translate3d(0," + (-6 * d) + "%,0) scale(" + (1.16 + d * .14 + exit * .22) + ")";
        detail.style.transform = "scale(" + (1 + phase * .12) + ")";
      } else if (scene === homes) {
        lens.style.transform = pointer + "translate3d(" + (d * 4) + "%,0,0) scale(" + (1.015 + (1-phase) * .16 + exit * .12) + ")";
        detail.style.transform = "scaleX(" + (1.17 - phase * .17) + ")";
      } else if (scene === pool) {
        lens.style.transform = pointer + "scale(" + (1.02 + phase * .21) + ")";
        detail.style.transform = "scaleX(" + (1.23 - .23 * phase) + ")";
      } else {
        const finish = range(-.69,0,d);
        lens.style.transform = pointer + "scale(" + (1.38 - .38 * finish) + ")";
        node.west.style.transform = "translate3d(" + (-28 * finish - x * 2) + "%,0,0)";
      }
    });
    onward(progress);
  }

  function readScroll() {
    target = clamp(scrollY / distance) * end;
    invalidate();
  }
  function invalidate() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = 0;
    if (!animated) {
      active(Math.min(end,Math.max(0,Math.round(scrollY / scenes[0].offsetHeight))));
      return;
    }
    const dt = Math.min(60, now - last);
    last = now;
    const lerp = (a,b,k) => Math.abs(b-a) < .00015 ? b : a + (b-a) * (1-Math.exp(-dt/k));
    position = lerp(position, target, 66);
    pointers.x = lerp(pointers.x, pointerX, 185);
    pointers.y = lerp(pointers.y, pointerY, 185);
    paint(position);
    if (target !== position || pointers.x !== pointerX || pointers.y !== pointerY) invalidate();
  }

  function measure() {
    distance = Math.max(1, root.scrollHeight - innerHeight);
    readScroll();
  }
  function move(index, immediate = false, keyboard = false) {
    if (index < 0) return;
    const focus = () => {
      if (!keyboard || $("dialog[open]")) return;
      const heading = $("h1, h2", scenes[index]);
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
    };
    const to = animated ? index / end * distance : scenes[index].offsetTop;
    fly?.kill();
    if (immediate || !animated) {
      window.scrollTo(0,to);
      position = target = index;
      if (animated) paint(position);
      else active(index);
      focus();
      return;
    }
    const camera = { top: scrollY };
    fly = gsap.to(camera, {
      top: to, duration: Math.min(2, .75 + Math.abs(index - position) * .34),
      ease: "power2.inOut",
      onUpdate: () => window.scrollTo(0, camera.top),
      onComplete: focus
    });
  }
  function setup() {
    const initial = current < 0;
    const saved = initial ? findScene(location.hash) : current;
    fly?.kill();
    context?.revert();
    animated = !reduced();
    root.classList.toggle("motion", animated);
    current = -1;
    nodes.forEach(({scene}) => {
      scene.inert = false;
      scene.classList.remove("offstage");
      scene.removeAttribute("style");
      $$("[style]",scene).forEach(el => el.removeAttribute("style"));
    });
    nodes.forEach(node => node.visible = null);
    measure();
    if (saved >= 0) move(saved,true);
    position = target;
    if (!animated) { active(Math.round(target)); return; }
    paint(position);
    if (initial && !position) {
      context = gsap.context(() => {
        const intro = gsap.timeline({defaults: { ease:"power3.out" }});
        intro.from(".word b", {opacity:.05, yPercent:14, duration:1.08, stagger:.065})
          .from(".word small", {opacity:0, y:8, duration:.85}, .26)
          .from(".vapor img", {yPercent:10, duration:1.75}, 0)
          .from(".flock path", {x:-14, y:2, opacity:0, duration:1, stagger:.045}, .1);
      }, stage);
    }
  }
  setup();
  motionQuery.addEventListener("change",setup);
  window.addEventListener("resize",measure);
  window.addEventListener("scroll",readScroll,{passive:true});
  window.addEventListener("hashchange", () => move(findScene(location.hash), true));
  ["touchstart","wheel","pointerdown"].forEach(type => {
    window.addEventListener(type, () => fly?.kill(), {passive:true});
  });
  window.addEventListener("pointermove", e => {
    if (!animated || !finePointer.matches || $("dialog[open]")) return;
    pointerX = (e.clientX / innerWidth - .5) * 2;
    pointerY = (e.clientY / innerHeight - .5) * 2;
    invalidate();
  }, {passive:true});
  document.addEventListener("pointerleave", () => {pointerX = pointerY = 0; invalidate();});
  skyButtons.forEach(button => button.addEventListener("click", () => {
    skyButtons.forEach(b => b.setAttribute("aria-pressed",String(b === button)));
    cover.classList.toggle("night", button.dataset.sky === "night");
  }));

  const gallery = $("#gallery");
  const photos = $$(".slides img",gallery);
  let selected = 0;
  function slide(n) {
    selected = (n + photos.length) % photos.length;
    photos.forEach((photo,i) => photo.hidden = selected !== i);
    $(".caption p").textContent = photos[selected].alt;
    photos[(selected+1)%photos.length].loading = "eager";
    if (animated) gsap.fromTo(photos[selected],{opacity:.4},{opacity:1,duration:.35,overwrite:true,clearProps:"opacity"});
  }
  $$(".dismiss").forEach(button => button.onclick = () => button.closest("dialog").close());
  $$("dialog").forEach(d => d.addEventListener("click",event => {
    if (event.target === d) d.close();
  }));
  $$("[data-open]").forEach(button => button.addEventListener("click", () => {
    $("dialog[open]")?.close();
    const modal = document.getElementById(button.dataset.open);
    if (modal === gallery) slide(Number(button.dataset.slide || 0));
    modal.showModal();
  }));
  $$('a[href^="#"]').forEach(link => link.addEventListener("click",event => {
    const index = findScene(link.hash);
    if (index < 0) return;
    event.preventDefault();
    $("dialog[open]")?.close();
    move(index, false, event.detail === 0);
  }));
  $(".previous").onclick = () => slide(selected - 1);
  $(".following").onclick = () => slide(selected + 1);
  let startX = 0;
  $(".slides").addEventListener("touchstart", e => startX = e.touches[0].clientX, {passive:true});
  $(".slides").addEventListener("touchend", e => {
    const delta = e.changedTouches[0].clientX - startX;
    if (Math.abs(delta) > 42) slide(selected + Math.sign(delta));
  });
  document.addEventListener("keydown",e => {
    if (gallery.open && ["ArrowRight","ArrowLeft"].includes(e.key)) {
      slide(selected + (e.key === "ArrowLeft" ? 1 : -1));
      return;
    }
    if ($("dialog[open]") || !animated || e.altKey || e.ctrlKey || e.metaKey) return;
    if (["ArrowDown","ArrowUp","PageDown","PageUp","Home","End"," "].includes(e.key)) fly?.kill();
    if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      move(Math.max(0,Math.min(end,current + (e.key === "PageDown" ? 1 : -1))), false, true);
    }
  });

})();
