/** Draws now and on every frame, until `draw` returns false or it is stopped. */
export function eachFrame(draw: () => boolean | void) {
  let frame = 0;
  const next = () => {
    if (draw() !== false) frame = requestAnimationFrame(next);
  };
  next();
  return () => cancelAnimationFrame(frame);
}
