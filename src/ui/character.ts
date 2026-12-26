import {
  CAMERA_FOV,
  CAMERA_POSITION,
  CAMERA_TARGET,
  ENVIRONMENT_INTENSITY,
  FillyAnimator,
  FillyModel,
  type FillyState,
} from "@ohcnetwork/care-filly-character";
import {
  DirectionalLight,
  HemisphereLight,
  NeutralToneMapping,
  PMREMGenerator,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** Filly sits on CARE's pages all day, so it moves no more than it has to. */
const FRAME_MS = 30;
const SLEEPING_FRAME_MS = 100;
/** At rest, it falls asleep when the mouse has not moved for this long. */
const SLEEP_AFTER_MS = 5_000;

/** The light the character was designed in: colour, strength, and from where. */
const LIGHTS: [string, number, number, number, number][] = [
  ["#fffdf5", 2.2, -3.5, 5, 8],
  ["#e7f1e7", 0.45, 3, 1, 4],
  ["#e3f4cf", 0.4, -1, -2, 5],
  ["#f8ffe8", 0.65, 0, 3, -4],
];

export interface Character {
  /** Shows a mood. A louder voice, 0 to 1, moves the ears more. */
  feel(mood: FillyState, loudness: number | null): void;
  leave(): void;
}

/** Lets the page answer a click between two heavy steps. */
const breathe = () => new Promise((resolve) => setTimeout(resolve));

/**
 * Draws the moving Filly on a canvas. The character's own React component is
 * not used: it brings a second React renderer, which fails inside CARE.
 */
export async function bringToLife(
  canvas: HTMLCanvasElement,
  onLost: () => void,
): Promise<Character> {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
    // Without a graphics card the processor would draw it, and slow CARE down.
    failIfMajorPerformanceCaveat: true,
  });
  renderer.toneMapping = NeutralToneMapping;
  // Small, so it needs more than the screen's own pixels to look smooth.
  renderer.setPixelRatio(Math.max(devicePixelRatio, 2));

  const scene = new Scene();
  const room = new RoomEnvironment();
  const reflections = new PMREMGenerator(renderer);
  const surroundings = reflections.fromScene(room, 0.04);
  scene.environment = surroundings.texture;
  scene.environmentIntensity = ENVIRONMENT_INTENSITY;
  reflections.dispose();
  room.dispose();
  await breathe();
  scene.add(new HemisphereLight("#fffdf3", "#b0cba0", 0.9));
  for (const [color, strength, x, y, z] of LIGHTS) {
    const light = new DirectionalLight(color, strength);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.1, 50);
  camera.position.set(...CAMERA_POSITION);
  camera.lookAt(...CAMERA_TARGET);

  const model = new FillyModel();
  scene.add(model);
  const animator = new FillyAnimator();
  // The first time on a computer, its graphics card can take seconds to get
  // ready. Drawing at once would freeze CARE for that long.
  await renderer.compileAsync(scene, camera);

  let mood: FillyState = "idle";
  let lastFrame = performance.now();
  let lastMove = lastFrame;
  let request = 0;

  const draw = (now: number) => {
    request = requestAnimationFrame(draw);
    const isBored = mood === "idle" && now - lastMove > SLEEP_AFTER_MS;
    const shown = isBored ? "sleepy" : mood;
    const sinceLast = now - lastFrame;
    const isAsleep = shown === "sleepy" && animator.state === "sleepy";
    if (sinceLast < (isAsleep ? SLEEPING_FRAME_MS : FRAME_MS)) return;
    lastFrame = now;
    animator.setState(shown);
    model.applyPose(animator.update(sinceLast / 1000), animator.time);
    renderer.render(scene, camera);
  };
  const resizing = new ResizeObserver(() => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    // That wiped it, and the next frame may be a while.
    renderer.render(scene, camera);
  });
  resizing.observe(canvas);
  draw(lastFrame + FRAME_MS);

  const look = ({ clientX, clientY }: PointerEvent) => {
    lastMove = performance.now();
    const { left, top, width, height } = canvas.getBoundingClientRect();
    animator.setPointer(
      (clientX - left - width / 2) / (innerWidth / 2),
      -(clientY - top - height / 2) / (innerHeight / 2),
    );
  };
  addEventListener("pointermove", look, { passive: true });
  canvas.addEventListener("webglcontextlost", onLost);

  return {
    feel(next, loudness) {
      // Back from a call, it does not doze off at once.
      if (next !== mood) lastMove = performance.now();
      mood = next;
      animator.setAudioLevel(loudness);
    },
    leave() {
      cancelAnimationFrame(request);
      resizing.disconnect();
      removeEventListener("pointermove", look);
      canvas.removeEventListener("webglcontextlost", onLost);
      model.dispose();
      surroundings.dispose();
      renderer.dispose();
      // A browser allows only a few of these at a time.
      renderer.forceContextLoss();
    },
  };
}
