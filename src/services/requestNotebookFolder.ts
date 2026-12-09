import { documentDir, join, normalize } from '@tauri-apps/api/path';
import { open } from '@tauri-apps/plugin-dialog';

/** Ask macOS for access through its native picker and keep using the same notebook library. */
export async function requestNotebookFolder(): Promise<'selected' | 'cancelled' | 'wrong-folder'> {
  const folder = await join(await documentDir(), 'Notebook');
  const selected = await open({
    title: 'Select the Notebook folder in Documents',
    defaultPath: folder,
    directory: true,
    multiple: false,
    canCreateDirectories: false,
  });
  if (!selected) return 'cancelled';
  return await normalize(selected) === await normalize(folder) ? 'selected' : 'wrong-folder';
}
