import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

// JSON file store with atomic writes and in-process write serialization.
// The server is the only writer; reads use the cached in-memory object.
export class JsonStore {
  constructor(file, fallback) {
    this.file = file;
    this.fallback = fallback;
    this.data = undefined;
    this.writes = Promise.resolve();
  }

  async load() {
    if (this.data) return this.data;
    try {
      this.data = JSON.parse(await readFile(this.file, 'utf8'));
    } catch {
      this.data = structuredClone(this.fallback);
    }
    return this.data;
  }

  async update(mutate) {
    const run = async () => {
      const data = await this.load();
      mutate(data);
      const dir = path.dirname(this.file);
      const tmp = path.join(dir, `.${path.basename(this.file)}.tmp`);
      await mkdir(dir, { recursive: true });
      await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await rename(tmp, this.file);
      return data;
    };
    this.writes = this.writes.then(run, run);
    return this.writes;
  }
}
