const VIDEO_EXT_REGEX = /\.(mp4|m4v|webm|mov|ogg|ogv|mkv|avi|wmv|flv|ts|m2ts|mpg|mpeg)$/i;

export function isSupportedVideoFile(file: { name?: string; type?: string } | null | undefined): boolean {
  if (!file) return false;
  if (file.type && file.type.startsWith('video/')) return true;
  return VIDEO_EXT_REGEX.test(file.name ?? '');
}

export function inferVideoMimeType(fileName: string, reportedType?: string): string {
  if (reportedType && reportedType.startsWith('video/')) {
    if (reportedType === 'video/quicktime') return 'video/mp4';
    return reportedType;
  }
  const parts = fileName.split('.');
  const ext = (parts.length > 1 ? parts[parts.length - 1] : '')?.toLowerCase() ?? '';
  switch (ext) {
    case 'mp4':
    case 'm4v':
    case 'mov':
      return 'video/mp4';
    case 'webm':
    case 'mkv':
      return 'video/webm';
    case 'ogg':
    case 'ogv':
      return 'video/ogg';
    case 'avi':
      return 'video/x-msvideo';
    case 'wmv':
      return 'video/x-ms-wmv';
    case 'flv':
      return 'video/x-flv';
    case 'ts':
    case 'm2ts':
      return 'video/mp2t';
    case 'mpg':
    case 'mpeg':
      return 'video/mpeg';
    default:
      return 'video/mp4';
  }
}
