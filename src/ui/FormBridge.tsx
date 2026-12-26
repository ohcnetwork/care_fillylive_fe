import { useEffect } from "react";

import { type Invoke, openForm } from "@/tools/forms";

/** CARE mounts this inside an open clinical form and hands it the actions. */
export function FormBridge({
  actions,
  invoke,
}: {
  actions: { id: string }[];
  invoke: Invoke;
}) {
  // The actions come a moment after the form does. They come again when
  // another form is added to it, which is told to the model as well.
  useEffect(() => {
    if (actions.length) openForm.set({ invoke });
  }, [actions, invoke]);

  useEffect(
    () => () => {
      if (openForm.get().invoke === invoke) openForm.set({ invoke: null });
    },
    [invoke],
  );
  return null;
}
