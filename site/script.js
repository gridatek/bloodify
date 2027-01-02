// The demo: one attribute, data-state, goes from 1 to 4, and style.css does the rest.
const demo = document.getElementById("demo");
const steps = [...demo.querySelectorAll(".step")];
const play = demo.querySelector(".play");
const portOut = document.getElementById("port-out");
const LENGTH = [1600, 4000, 2600]; // how long states 1 to 3 stay; the fourth is the end

let timer;
let left = 0;
let since = 0;

function wait(ms) {
  left = ms;
  since = performance.now();
  timer = setTimeout(() => show(Number(demo.dataset.state) + 1, true), ms);
}

/** With `go`, it plays on from there. Otherwise it stays. */
function show(state, go) {
  clearTimeout(timer);
  demo.dataset.state = state;
  demo.classList.remove("paused");
  demo.classList.toggle("ended", !go || state === 4);
  portOut.setAttribute("aria-label", state < 3 ? "hello_world" : "hello-world");
  steps.forEach((step, i) => {
    step.classList.toggle("past", i < state - 1);
    if (i === state - 1) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
  const playing = go && state < 4;
  play.setAttribute("aria-label", playing ? "Pause the demo" : "Play the demo");
  if (playing) wait(LENGTH[state - 1]);
}

steps.forEach((step, i) => step.addEventListener("click", () => {
  watcher?.disconnect();
  show(i + 1, false);
}));

play.addEventListener("click", () => {
  watcher?.disconnect();
  if (demo.classList.contains("ended")) {
    demo.dataset.state = 0; // for one frame, so that state 1 starts over
    requestAnimationFrame(() => show(1, true));
    return;
  }
  const paused = demo.classList.toggle("paused");
  play.setAttribute("aria-label", paused ? "Go on with the demo" : "Pause the demo");
  if (paused) {
    clearTimeout(timer);
    left -= performance.now() - since;
  } else wait(left);
});

let watcher;
document.documentElement.classList.add("js");
if (matchMedia("(prefers-reduced-motion: reduce)").matches) show(2, false);
else {
  demo.dataset.state = 0;
  // Plays once, when the demo reaches the middle of the window. That works on small windows too, where half of it never fits.
  watcher = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    watcher.disconnect();
    show(1, true);
  }, { rootMargin: "-50% 0px -50% 0px" });
  watcher.observe(demo);
}

for (const button of document.querySelectorAll(".copy")) {
  const code = button.parentElement.querySelector("code");
  const label = button.getAttribute("aria-label");
  let back;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
    } catch {
      getSelection().selectAllChildren(code); // not allowed to copy, so make it easy to do by hand
      return;
    }
    button.classList.add("copied");
    button.setAttribute("aria-label", "Copied");
    clearTimeout(back);
    back = setTimeout(() => {
      button.classList.remove("copied");
      button.setAttribute("aria-label", label);
    }, 2000);
  });
}
