export {
  type FsEntryKind,
  type FsStat,
  type FsChangeEvent,
  type IFsBackend,
  type IFileSystemService,
  IFileSystemServiceId
} from './types';

export { MemoryBackend } from './backends';

export {
  LocalDirectoryBackend,
  isFileSystemAccessSupported,
  type LocalPermissionMode,
  type LocalPermissionState,
  type FsAccessHandle,
  type FsAccessFileHandle,
  type FsAccessDirectoryHandle,
  type FsAccessWritableFileStream,
  type FsAccessFileLike,
  type FileSystemAccessWindowLike,
  type LocalFileMeta,
  type LocalConflictInfo,
  type LocalDirectoryBackendOptions,
  type LocalWorkspaceScanResult
} from './local-fs-backend';

export { FileSystemService } from './vfs-service';
