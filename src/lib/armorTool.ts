import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api } from "./api";

export const MANGIE_PATREON = "https://www.patreon.com/mangiew";

/** Ask for the user's copy of Mangie's armor tool. True once it's set. */
export async function pickArmorTool(): Promise<boolean> {
  const path = await openDialog({ title: "Select MMArmorReplacementEditor.exe", filters: [{ name: "Mangie's armor tool", extensions: ["exe"] }] });
  if (!path) return false;
  await api.setArmorTool(path as string);
  return true;
}
