export class BindCollector {
  private counter = 0;
  readonly binds: Record<string, unknown> = {};

  add(value: unknown): string {
    const name = `dz_b${this.counter++}`;
    this.binds[name] = value;
    return name;
  }

  addBetween(lo: unknown, hi: unknown): string {
    const base = `dz_b${this.counter++}`;
    this.binds[`${base}_lo`] = lo;
    this.binds[`${base}_hi`] = hi;
    return base;
  }

  get size(): number {
    return Object.keys(this.binds).length;
  }
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_$#]{0,127}$/;

export function isValidIdentifier(name: string): boolean {
  return IDENT_RE.test(name);
}

export function quoteIdentifier(name: string): string {
  if (!isValidIdentifier(name)) {
    throw new Error(`Invalid Oracle identifier: ${name}`);
  }
  return `"${name.toUpperCase()}"`;
}
