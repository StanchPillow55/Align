// Lets node:test import the app's files the way Next does: "@/lib/x" and "./x"
// without an extension.
import { registerHooks } from "node:module";

const root = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    const target = specifier.startsWith("@/") ? new URL(specifier.slice(2), root).href : specifier;
    try {
      return next(target, context);
    } catch (error) {
      if (!/^(\.|file:)/.test(target)) throw error;
      return next(`${target}.ts`, context);
    }
  },
});
