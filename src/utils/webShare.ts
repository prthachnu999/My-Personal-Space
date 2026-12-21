export type NativeShareResult =
  | { status: 'shared'; count: number }
  | { status: 'cancelled' }
  | { status: 'unsupported'; reason: string };

export async function shareFilesNative(
  files: File[],
  title?: string
): Promise<NativeShareResult> {
  if (!files.length) {
    return { status: 'unsupported', reason: 'ยังไม่มีไฟล์สำหรับแชร์' };
  }
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') {
    return {
      status: 'unsupported',
      reason: 'เบราว์เซอร์นี้ไม่รองรับการแชร์ไฟล์ตรง (รองรับบนมือถือ / Safari / Edge)',
    };
  }

  if (!nav.canShare({ files })) {
    return {
      status: 'unsupported',
      reason: 'ชนิดไฟล์หรือจำนวนไฟล์นี้ไม่รองรับการแชร์ผ่านระบบเครื่อง (ลองกดดาวน์โหลดแทน)',
    };
  }

  try {
    await nav.share({
      title: title || (files.length === 1 ? files[0].name : `${files.length} ไฟล์จาก Studio OS`),
      files,
    });
    return { status: 'shared', count: files.length };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return {
      status: 'unsupported',
      reason: 'ไม่สามารถเปิดหน้าต่างแชร์ได้ในขณะนี้',
    };
  }
}
