// Zstandard decode worker for external runtime chunks (protocol: zstd-worker-core.js).
import { ZSTDDecoder } from '../../vendor/addons/libs/zstddec.module.js';
import { installZstdWorker } from './zstd-worker-core.js';

installZstdWorker(self, async () => {
  const decoder = new ZSTDDecoder();
  await decoder.init();
  return decoder;
});
