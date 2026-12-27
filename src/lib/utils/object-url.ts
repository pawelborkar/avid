export interface ObjectUrlDriver {
  createObjectURL(blob: Blob | File): string;
  revokeObjectURL(url: string): void;
}

const defaultDriver: ObjectUrlDriver = {
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url)
};

interface TrackedUrlEntry {
  url: string;
  owner: string;
  createdAt: number;
}

/**
 * Centralized tracker guaranteeing 1:1 parity between createObjectURL and
 * revokeObjectURL calls, idempotent revocation, and owner-scoped cleanup.
 */
export class ObjectUrlManager {
  private readonly entries = new Map<string, TrackedUrlEntry>();
  private readonly driver: ObjectUrlDriver;

  constructor(driver: ObjectUrlDriver = defaultDriver) {
    this.driver = driver;
  }

  create(blob: Blob | File, owner = 'global'): string {
    const url = this.driver.createObjectURL(blob);
    this.entries.set(url, { url, owner, createdAt: Date.now() });
    return url;
  }

  revoke(url: string | null | undefined): boolean {
    if (!url) return false;
    const existed = this.entries.delete(url);
    if (existed) {
      this.driver.revokeObjectURL(url);
    }
    return existed;
  }

  replace(previousUrl: string | null | undefined, blob: Blob | File, owner = 'global'): string {
    const nextUrl = this.create(blob, owner);
    if (previousUrl && previousUrl !== nextUrl) {
      this.revoke(previousUrl);
    }
    return nextUrl;
  }

  revokeByOwner(owner: string): number {
    let count = 0;
    for (const [url, entry] of this.entries) {
      if (entry.owner === owner) {
        this.entries.delete(url);
        this.driver.revokeObjectURL(url);
        count += 1;
      }
    }
    return count;
  }

  revokeAll(): number {
    const urls = Array.from(this.entries.keys());
    this.entries.clear();
    for (const url of urls) {
      this.driver.revokeObjectURL(url);
    }
    return urls.length;
  }

  has(url: string): boolean {
    return this.entries.has(url);
  }

  get activeCount(): number {
    return this.entries.size;
  }

  getActiveByOwner(owner: string): string[] {
    const out: string[] = [];
    for (const entry of this.entries.values()) {
      if (entry.owner === owner) {
        out.push(entry.url);
      }
    }
    return out;
  }
}

export const sharedObjectUrls = new ObjectUrlManager();
