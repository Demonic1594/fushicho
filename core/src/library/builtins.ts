import { SOURCES } from "fushicho:builtins";
import type { PluginDef } from "../plugins";
import { CLIENTS } from "./index";

/**
 * The plugins that are part of the core: the files of plugins/library named
 * in plugins/library/builtin.json. scripts/library.mjs puts each file in the
 * bundle as a function, next to the facts from its index entry.
 *
 * A file's code runs when its plugin starts or its settings page is opened,
 * not at boot, so plugins that stay off cost Discord's start nothing.
 */
export function builtInPlugins(): PluginDef[] {
  return SOURCES.map(function (s) {
    let real: PluginDef | null = null;
    const load = function (): PluginDef {
      if (!real) s.run({ plugins: { register: function (def: PluginDef) { real = def; } } });
      return real!;
    };
    return {
      id: s.id, name: s.name, description: s.description, version: s.version, authors: ["Fushicho"],
      origin: { client: s.client, plugin: s.original, by: s.by, differs: s.differs },
      get settings() { return s.settings ? load().settings : undefined; },
      start: function (api: any) { return load().start(api); },
      stop: function () { return real && real.stop ? real.stop() : undefined; },
    };
  });
}

/** "After Vencord's NoReplyMention", or "" for a plugin with no known origin. */
export function originText(origin: { client: string; plugin: string } | undefined): string {
  const client = origin && CLIENTS.filter(function (c) { return c.id === origin.client; })[0];
  return client ? "After " + client.name + "'s " + origin!.plugin : "";
}
