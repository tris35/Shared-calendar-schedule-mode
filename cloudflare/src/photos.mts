// 照片和附加文件：存在 Cloudflare R2（binding PHOTOS）；备份复制到另一个 R2（binding PHOTO_BACKUP）
const bucket = (name: string) => {
  const b = (globalThis as any).__CF?.[name];
  if (!b) throw new Error(`没有设定照片空间（R2 binding ${name}）`);
  return b;
};

export async function putPhoto(key: string, data: ArrayBuffer, mime: string) {
  await bucket("PHOTOS").put(key, data, { httpMetadata: { contentType: mime } });
}
export async function getPhotoData(key: string): Promise<ArrayBuffer | null> {
  const obj = await bucket("PHOTOS").get(key);
  return obj ? await obj.arrayBuffer() : null;
}
export async function deletePhotoData(key: string) {
  await bucket("PHOTOS").delete(key).catch(() => {});
}
export async function backupPhoto(key: string) {
  const obj = await bucket("PHOTOS").get(key);
  if (!obj) throw new Error(`照片备份失败（找不到 ${key}）`);
  await bucket("PHOTO_BACKUP").put(key, obj.body, { httpMetadata: obj.httpMetadata });
}
export async function dropPhotoBackup(key: string) {
  await bucket("PHOTO_BACKUP").delete(key).catch(() => {});
}
