/**
 * File actions and commands (T077, FR-002, FR-080–FR-087): model.new (Ctrl/Cmd+Alt+N), model.open
 * (Ctrl/Cmd+O), model.save (Ctrl/Cmd+S), model.saveAs (Ctrl/Cmd+Shift+S). Opening goes through
 * `safeParse`; any failure shows an alert and leaves the current model untouched (FR-084). After
 * load() the canvas applies the loaded viewport (store `loadId`, see SchemaCanvas).
 */
import type { CommandRegistry } from "./commands";
import { DEFAULT_FILE_NAME, type FileService } from "./fileService/fileService";
import type { EditorStore } from "./store";
import type { UiStore } from "./ui";
import { emptyModel } from "@/domain/model";
import { checkFileSize, safeParse } from "@/domain/serialization/parse";
import { serialize } from "@/domain/serialization/serialize";

export interface FileActions {
  newModel(): Promise<void>;
  open(): Promise<void>;
  save(saveAs: boolean): Promise<void>;
}

export interface FileActionDeps {
  editor: EditorStore;
  ui: UiStore;
  files: FileService;
  /** Asks before discarding unsaved changes (unsavedGuard). */
  confirmDiscard(): Promise<boolean>;
}

export function createFileActions({
  editor,
  ui,
  files,
  confirmDiscard,
}: FileActionDeps): FileActions {
  const cannotOpen = (name: string, message: string) =>
    ui.getState().openAlert({ title: `Cannot open ${name}`, message });

  return {
    async newModel() {
      if (!(await confirmDiscard())) return;
      editor.getState().load(emptyModel());
      files.forget();
      ui.getState().setFileName(null);
    },

    async open() {
      if (!(await confirmDiscard())) return;
      const file = await files.open();
      if (!file) return;
      const tooLarge = checkFileSize(file.size);
      if (tooLarge) return cannotOpen(file.name, tooLarge);
      const result = safeParse(await file.read());
      if (!result.ok) return cannotOpen(file.name, result.message);
      editor.getState().load(result.model);
      ui.getState().setFileName(file.name);
    },

    async save(saveAs) {
      const { model, revision } = editor.getState();
      const text = serialize(model);
      const suggestedName = ui.getState().fileName ?? DEFAULT_FILE_NAME;
      const saved = await files.save(text, { saveAs, suggestedName });
      if (!saved) return;
      // Mark the revision that was serialized; edits made while the picker was open stay dirty.
      if (editor.getState().revision === revision) editor.getState().markSaved();
      ui.getState().setFileName(saved.name);
    },
  };
}

export function registerFileCommands(registry: CommandRegistry, actions: FileActions): () => void {
  const report = (promise: Promise<void>) => {
    promise.catch((error: unknown) => console.error(error));
  };
  const offs = [
    registry.register({
      id: "model.new",
      title: "New model",
      shortcuts: ["Mod+Alt+N"],
      scope: "global",
      run: () => report(actions.newModel()),
    }),
    registry.register({
      id: "model.open",
      title: "Open…",
      shortcuts: ["Mod+O"],
      scope: "global",
      run: () => report(actions.open()),
    }),
    registry.register({
      id: "model.save",
      title: "Save",
      shortcuts: ["Mod+S"],
      scope: "global",
      run: () => report(actions.save(false)),
    }),
    registry.register({
      id: "model.saveAs",
      title: "Save as…",
      shortcuts: ["Mod+Shift+S"],
      scope: "global",
      run: () => report(actions.save(true)),
    }),
  ];
  return () => offs.forEach((off) => off());
}
