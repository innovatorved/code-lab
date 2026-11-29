# `@code-lab/fs`

Layer 1 (`platform`) virtual filesystem service (`IFileSystemService`) with hot-swappable storage backends:

- `MemoryBackend` — fast deterministic in-memory `Uint8Array` storage for tests and ephemeral sandboxes.
