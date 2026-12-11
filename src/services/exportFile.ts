import { invoke } from '@tauri-apps/api/core';

/** Sends a save-dialog destination and file contents without JSON-encoding the bytes. */
export async function writeExportFile(path: string, bytes: Uint8Array): Promise<void> {
  const filePath = new TextEncoder().encode(path);
  const payload = new Uint8Array(4 + filePath.byteLength + bytes.byteLength);
  new DataView(payload.buffer).setUint32(0, filePath.byteLength, true);
  payload.set(filePath, 4);
  payload.set(bytes, 4 + filePath.byteLength);
  await invoke('write_export', payload);
}
