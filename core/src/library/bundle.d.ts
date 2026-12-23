/** Made at build time by scripts/library.mjs from plugins/library. */
declare module "fushicho:builtins" {
  export const SOURCES: Array<{
    id: string; name: string; description: string; client: string; original: string; by: string[]; differs: string; version: string;
    /** It has a settings page. */
    settings: boolean;
    run(fushicho: any): void;
  }>;
}
