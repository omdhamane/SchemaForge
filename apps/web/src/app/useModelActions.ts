/** Model actions bound to the editor store in context (tests may provide their own store). */
import { useMemo } from "react";
import { createModelActions, type ModelActions } from "./registerModelCommands";
import { useEditorStoreApi } from "./store";
import { uiStore } from "./ui";

export function useModelActions(): ModelActions {
  const editor = useEditorStoreApi();
  return useMemo(() => createModelActions(editor, uiStore), [editor]);
}
